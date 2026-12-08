import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DownloadConfirmation,
  DownloadOverlay,
  activeDownload,
  idleDownload,
} from './DownloadPanel';
import type {
  Attachment,
  CollectionView,
  DownloadView,
  MediaEditInput,
  MediaDeleteInput,
  SavePostCommentInput,
  SavePostDraftInput,
  GenerateCaptionInput,
  GeneratePostCommentInput,
  CaptionLanguage,
  PostDraftActionInput,
  AIContentDraft,
  CreateLocalPostInput,
} from '../shared/contracts';
import type { MobilePublicationStatus } from '../shared/mobile-publications';
import { displayDate, filterPosts, isSavedPost, pendingPostCount, postMedia } from './view-model';
import { Icon } from './Icon';
import { PostCard } from './PostCard';
import { PostDetailModal } from './PostDetailModal';
import { AIContentModal } from './AIContentModal';
import { AiWorkLayer } from './AiWorkLayer';
import { useToast, useToastMessage } from './toast';
import { Pagination } from './Pagination';
import { paginate, POST_PAGE_SIZE, type PostListMode } from './post-pagination';
import { defaultDateRange, type DateRange } from './date-range';
import { DatePicker } from './DatePicker';
import { PostRegistrationModal } from './PostRegistrationModal';
import { RegisteredPostCard } from './RegisteredPostCard';
import { LocalPostModal } from './LocalPostModal';
import { matchesDateRange } from './date-range';
import { parseAICaptionResponse, parseAICommentResponse } from './ai-caption-response';
import { captionSuggestionContext } from './registration-model';
import { accountPersona } from './mobile-publication-model';
import './registration.css';
import { SettingsModal } from './SettingsModal';
import { AccountManagementModal } from './AccountManagementModal';
import { managedThreadsExpiryNotice } from './ManagedThreadsAccountSettings';
import { AppAccountMenu } from './AppAccountMenu';
import './settings.css';
import { useThreadsApi } from './use-threads-api';
import { latestPublication } from './ThreadsPublicationPanel';
import { createUpdateBlockReporter, updateBlockedByUi } from './update-blocker';
import { createDownloadPolling, downloadPollingDelay } from './download-polling';
import { DailyBoard } from './DailyBoard';
import { useDaily } from './use-daily';
import { PendingReleaseNotes } from './ReleaseNotesDialog';

const captionCacheKey = (root: string, postKey: string) => JSON.stringify([root, postKey]);

export function App({
  serviceAvailable = true,
  displayName = '',
  accountBusy = false,
  onChangePassword,
  onSignOut,
}: {
  serviceAvailable?: boolean;
  displayName?: string;
  accountBusy?: boolean;
  onChangePassword(): void;
  onSignOut(): void;
}) {
  const serviceAvailableRef = useRef(serviceAvailable);
  serviceAvailableRef.current = serviceAvailable;
  const [view, setView] = useState<CollectionView>({ snapshot: null, error: null });
  const [busy, setBusy] = useState(true);
  const [account, setAccount] = useState('');
  const [query, setQuery] = useState('');
  const [dateRange, setDateRange] = useState<DateRange>(() => defaultDateRange());
  const [page, setPage] = useState(1);
  const [listMode, setListMode] = useState<PostListMode>(POST_PAGE_SIZE);
  const [scrollLimit, setScrollLimit] = useState<number>(POST_PAGE_SIZE);
  const scrollSentinel = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, number>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [localPostOpen, setLocalPostOpen] = useState(false);
  const [maintaining, setMaintaining] = useState(false);
  const [startingDownload, setStartingDownload] = useState(false);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const [download, setDownload] = useState(idleDownload);
  const [exporting, setExporting] = useState<string | null>(null);
  const setActionNotice = useToast();
  const [savingEdit, setSavingEdit] = useState(false);
  const editPending = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const deletePending = useRef(false);
  const [savingComment, setSavingComment] = useState(false);
  const commentPending = useRef(false);
  const [libraryTab, setLibraryTab] = useState<'source' | 'registered'>('source');
  // 일상 first and selected on opening: the main work now (2026-12-03, the user's call).
  const [mode, setMode] = useState<'collection' | 'daily'>('daily');
  const [dailyDialogOpen, setDailyDialogOpen] = useState(false);
  const daily = useDaily(serviceAvailable);
  const [registration, setRegistration] = useState<{
    postKey: string;
    mode: 'view' | 'edit';
  } | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [sendingMobile, setSendingMobile] = useState(false);
  const [generatingCaption, setGeneratingCaption] = useState(false);
  const [aiContentEnabled, setAIContentEnabled] = useState(false);
  const [contentPostKey, setContentPostKey] = useState<string | null>(null);
  const [contentDraft, setContentDraft] = useState<AIContentDraft | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [generatingContent, setGeneratingContent] = useState(false);
  const contentRequest = useRef(0);
  const contentPending = useRef(false);
  const draftPending = useRef(false);
  const captionPending = useRef(false);
  const captionSuggestions = useRef(
    new Map<
      string,
      {
        language: CaptionLanguage;
        /** The account and persona the suggestions were written for. */
        context: string;
        captions: string[] | null;
        translations?: string[];
      }
    >(),
  );
  const threads = useThreadsApi(
    settingsOpen || !!registration || libraryTab === 'registered',
    view.snapshot?.libraryId ?? view.snapshot?.root ?? '',
    serviceAvailable,
  );
  // Phone publishing completes on the service; read it when the registered list is shown or refreshed.
  const [mobileStatuses, setMobileStatuses] = useState<{
    libraryId: string;
    statuses: MobilePublicationStatus[];
  } | null>(null);
  const [statusRequest, setStatusRequest] = useState(0);
  // App remounts per signed-in user, so this reminds once per login, not on service flickers.
  const expiryNoticeChecked = useRef(false);
  useEffect(() => {
    if (!serviceAvailable || expiryNoticeChecked.current) return;
    expiryNoticeChecked.current = true;
    window.threadsMedia.getManagedThreadsAccounts().then(
      (result) => {
        const message = managedThreadsExpiryNotice(
          result.accounts,
          result.refreshWindowDays,
          Date.now(),
        );
        if (message)
          setActionNotice({
            message,
            error: true,
            action: { label: '계정 관리', onClick: () => setAccountsOpen(true) },
          });
      },
      () => {
        expiryNoticeChecked.current = false;
      },
    );
  }, [serviceAvailable, setActionNotice]);
  const statusLibrary =
    libraryTab === 'registered' && !registration && serviceAvailable
      ? (view.snapshot?.libraryId ?? '')
      : '';
  useEffect(() => {
    if (!statusLibrary) return;
    let disposed = false;
    window.threadsMedia.getMobilePublicationStatuses().then(
      (result) => {
        // A failed read keeps the last badges rather than flickering them away.
        if (!disposed && result.status === 'ok')
          setMobileStatuses({ libraryId: statusLibrary, statuses: result.statuses });
      },
      () => {},
    );
    return () => {
      disposed = true;
    };
  }, [statusLibrary, statusRequest]);
  const localMutation =
    sendingMobile ||
    threads.working ||
    maintaining ||
    savingEdit ||
    deleting ||
    savingComment ||
    savingDraft ||
    generatingCaption ||
    generatingContent;
  const exportPending = useRef(false);
  const downloadPending = useRef(false);
  const revision = useRef(-1);
  const downloading = activeDownload(download) || startingDownload;
  const downloadingRef = useRef(downloading);
  downloadingRef.current = downloading;
  const downloadPolling = useRef<ReturnType<typeof createDownloadPolling> | null>(null);
  const updateReporter = useRef<ReturnType<typeof createUpdateBlockReporter> | null>(null);
  const updateBlocked =
    !serviceAvailable ||
    updateBlockedByUi({
      busy,
      downloading,
      exporting,
      localMutation,
      selected,
      registration: registration ?? (localPostOpen ? {} : null),
      settingsOpen,
      accountsOpen,
      contentPostKey,
      confirmDownload,
      dailyDialogOpen,
      dailyWorking: daily.working,
    });
  useLayoutEffect(() => {
    const reporter = createUpdateBlockReporter((blocked) =>
      window.threadsMedia.reportUpdateBlocked(blocked),
    );
    updateReporter.current = reporter;
    return () => {
      reporter.dispose();
      updateReporter.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    updateReporter.current!.report(updateBlocked);
  }, [updateBlocked]);
  const snapshot = view.snapshot;
  const deletionRecovery =
    view.error?.code === 'deletion_recovery_required' ||
    !!snapshot?.warnings.some((warning) => warning.code === 'deletion_recovery_required');
  useToastMessage(
    deletionRecovery
      ? '이전 삭제 작업을 정리해야 합니다. 상단의 삭제 작업 복구를 눌러 주세요.'
      : view.error?.message,
  );
  const downloadRecovery =
    !download.resumable && (download.recoverable || view.error?.code === 'busy');
  const localPostRecovery = view.error?.code === 'local_post_recovery_required';
  const posts = useMemo(
    () =>
      (snapshot?.posts ?? []).map((post) =>
        aiContentEnabled ? post : { ...post, aiImages: undefined },
      ),
    [snapshot, aiContentEnabled],
  );
  const savedPosts = useMemo(
    () =>
      posts.filter((post) => post.origin !== 'local' && !post.sourceDeleted && isSavedPost(post)),
    [posts],
  );
  const pendingPosts = pendingPostCount(posts);
  const registeredPosts = useMemo(() => posts.filter((post) => post.draft), [posts]);
  const accounts = useMemo(
    () =>
      [
        ...new Set(
          (libraryTab === 'source' ? savedPosts : registeredPosts).map((post) => post.account),
        ),
      ].sort(),
    [libraryTab, savedPosts, registeredPosts],
  );
  const visible = useMemo(() => {
    if (libraryTab === 'source') return filterPosts(savedPosts, account, query, dateRange);
    const term = query.trim().toLocaleLowerCase();
    return registeredPosts
      .filter(
        (post) =>
          (!account || post.account === account) &&
          matchesDateRange(post.draft!.updatedAt, dateRange) &&
          (!term ||
            `${post.origin === 'local' ? '직접 작성' : post.account}\n${post.postId}\n${post.draft!.caption}`
              .toLocaleLowerCase()
              .includes(term)),
      )
      .sort((a, b) => Date.parse(b.draft!.updatedAt) - Date.parse(a.draft!.updatedAt));
  }, [libraryTab, savedPosts, registeredPosts, account, query, dateRange]);
  const registrationPost = posts.find((post) => post.key === registration?.postKey);
  const draftProblem = snapshot?.warnings.find(
    (warning) => warning.code === 'drafts_unavailable',
  )?.message;

  const contentPost = posts.find((p) => p.key === contentPostKey);
  const detail = visible.find((post) => post.key === selected);
  const scrolling = listMode === 'scroll';
  const paginated = useMemo(
    () => paginate(visible, page, listMode === 'scroll' ? POST_PAGE_SIZE : listMode),
    [visible, page, listMode],
  );
  const shownPosts = scrolling ? visible.slice(0, scrollLimit) : paginated.items;
  const hasMore = scrolling && shownPosts.length < visible.length;
  useEffect(() => {
    if (page !== paginated.page) setPage(paginated.page);
  }, [page, paginated.page]);
  useEffect(() => {
    const sentinel = scrollSentinel.current;
    if (!hasMore || detail || registrationPost || !sentinel) return;
    let consumed = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (consumed || !entries.some((entry) => entry.isIntersecting)) return;
        consumed = true;
        observer.disconnect();
        setScrollLimit((limit) => Math.min(limit + POST_PAGE_SIZE, visible.length));
      },
      { rootMargin: '0px 0px 240px 0px' },
    );
    observer.observe(sentinel);
    return () => {
      consumed = true;
      observer.disconnect();
    };
  }, [
    hasMore,
    scrollLimit,
    visible.length,
    account,
    query,
    dateRange.from,
    dateRange.to,
    snapshot?.root,
    detail?.key,
    registrationPost?.key,
    mode,
  ]);
  function resetList() {
    setPage(1);
    setScrollLimit(POST_PAGE_SIZE);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function changeListMode(mode: PostListMode) {
    setListMode(mode);
    resetList();
  }
  function changePage(next: number) {
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function changePosition(key: string, ordinal: number) {
    setPositions((previous) => ({ ...previous, [key]: ordinal }));
  }
  async function act(action: () => Promise<CollectionView>) {
    setBusy(true);
    try {
      const next = await action();
      setView(next);
      if (next.error) setActionNotice({ message: next.error.message, error: true });
    } catch {
      const message = '앱과 연결하지 못했습니다. 다시 시도하세요.';
      setView((old) => ({
        ...old,
        error: { code: 'app_connection', message },
      }));
      setActionNotice({ message, error: true });
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const capabilities = await window.threadsMedia.capabilities();
        if (!disposed) setAIContentEnabled(capabilities.aiContent === true);
      } catch {
        // Keep development-only controls hidden when capabilities cannot be read.
      }
    })();
    return () => {
      disposed = true;
    };
  }, []);
  useEffect(() => {
    void act(async () => {
      const current = await window.threadsMedia.current();
      const root = await window.threadsMedia.libraryRoot();
      return root ? current : window.threadsMedia.chooseFolder();
    });
  }, []);
  useEffect(() => {
    let disposed = false;
    const poller = createDownloadPolling({
      enabled: () => serviceAvailableRef.current,
      delay: () => downloadPollingDelay(downloadingRef.current),
      poll: async () => {
        const state = await window.threadsMedia.downloadStatus();
        if (disposed || !serviceAvailableRef.current) return;
        setDownload(state);
        if (revision.current !== state.revision) {
          revision.current = state.revision;
          const updated = await window.threadsMedia.current();
          if (!disposed && serviceAvailableRef.current) setView(updated);
        }
      },
    });
    downloadPolling.current = poller;
    return () => {
      disposed = true;
      poller.stop();
      downloadPolling.current = null;
    };
  }, []);
  useEffect(() => {
    downloadPolling.current?.wake();
  }, [serviceAvailable, downloading]);

  async function downloadAction(action: () => Promise<DownloadView>) {
    try {
      setDownload(await action());
    } catch {
      setDownload((old) => ({
        ...old,
        phase: 'error',
        problem: {
          code: 'download_connection',
          message: '다운로드 요청을 처리하지 못했습니다. 원본을 새로고침해 확인하세요.',
        },
      }));
    }
  }

  async function startDownloads() {
    if (downloadPending.current) return;
    downloadPending.current = true;
    setStartingDownload(true);
    setActionNotice(null);
    try {
      await downloadAction(() =>
        download.resumable
          ? window.threadsMedia.resumeDownloads()
          : window.threadsMedia.startDownload(),
      );
    } finally {
      downloadPending.current = false;
      setStartingDownload(false);
    }
  }

  async function saveMediaEdit(input: MediaEditInput): Promise<Attachment | null> {
    if (editPending.current) throw new Error('편집본을 저장하고 있습니다.');
    editPending.current = true;
    setSavingEdit(true);
    try {
      const result = await window.threadsMedia.saveMediaEdit(input);
      if (result.status === 'error') throw new Error(result.problem.message);
      setView(result.view);
      const post = result.view.snapshot?.posts.find((entry) => entry.key === input.postKey);
      return post
        ? (postMedia(post).find((entry) => entry.mediaId === result.mediaId) ?? null)
        : null;
    } finally {
      editPending.current = false;
      setSavingEdit(false);
    }
  }

  async function savePostComment(input: SavePostCommentInput): Promise<void> {
    if (commentPending.current) throw new Error('댓글 정보를 저장하고 있습니다.');
    commentPending.current = true;
    setSavingComment(true);
    try {
      const result = await window.threadsMedia.savePostComment(input);
      if (result.status === 'error') throw new Error(result.problem.message);
      setView(result.view);
      setActionNotice({
        error: !!result.view.error,
        message: result.view.error?.message ?? result.notice ?? '댓글 정보를 저장했습니다.',
      });
    } finally {
      commentPending.current = false;
      setSavingComment(false);
    }
  }

  async function savePostDraft(
    input: SavePostDraftInput,
    options: { accountChanged: boolean },
  ): Promise<void> {
    if (draftPending.current) throw new Error('게시글을 저장하고 있습니다.');
    draftPending.current = true;
    setSavingDraft(true);
    try {
      const result = await window.threadsMedia.savePostDraft(input);
      if (result.status === 'error') throw new Error(result.problem.message);
      setView(result.view);
      setRegistration(null);
      setSelected(null);
      setLibraryTab('registered');
      setAccount('');
      setQuery('');
      setDateRange(defaultDateRange());
      resetList();
      const saved =
        input.expectedRevision === null ? '게시글을 등록했습니다.' : '게시글을 수정했습니다.';
      setActionNotice(
        result.view.error
          ? {
              error: true,
              message: result.noteSaved
                ? result.view.error.message
                : `${result.view.error.message} 계정 기록도 저장하지 못했습니다. 글을 다시 열어 계정을 확인하세요.`,
            }
          : !result.noteSaved
            ? {
                error: true,
                message: `${saved} 계정 기록을 저장하지 못했습니다. 글을 다시 열어 계정을 확인하세요.`,
              }
            : {
                error: false,
                message: options.accountChanged
                  ? `${saved} 계정을 바꿨습니다. 캡션과 댓글을 이 계정에 맞게 다시 확인하세요.`
                  : saved,
              },
      );
    } finally {
      draftPending.current = false;
      setSavingDraft(false);
    }
  }
  async function createLocalPost(input: CreateLocalPostInput): Promise<void> {
    if (draftPending.current) throw new Error('게시글을 저장하고 있습니다.');
    draftPending.current = true;
    setSavingDraft(true);
    try {
      const result = await window.threadsMedia.createLocalPost(input);
      if (result.status === 'error') throw new Error(result.problem.message);
      setView(result.view);
      setLocalPostOpen(false);
      setLibraryTab('registered');
      setAccount('');
      setQuery('');
      setDateRange(defaultDateRange());
      resetList();
      setActionNotice({
        error: !!result.view.error,
        message: result.view.error
          ? `게시글을 등록했습니다. ${result.view.error.message}`
          : '직접 작성한 게시글을 등록했습니다.',
      });
    } finally {
      draftPending.current = false;
      setSavingDraft(false);
    }
  }
  async function runContent(postKey: string, language: 'en' | 'ko' | 'ja', request: number) {
    if (!aiContentEnabled) return;
    try {
      const result = await window.threadsMedia.generateContent({ postKey, language });
      if (request !== contentRequest.current) return;
      if (result.status === 'generated') {
        setContentDraft(result.draft);
        try {
          const updated = await window.threadsMedia.current();
          if (request === contentRequest.current) setView(updated);
        } catch {
          setContentError('AI 초안을 저장했지만 목록을 갱신하지 못했습니다. 새로고침해 주세요.');
        }
      } else if (result.status === 'error') setContentError(result.problem.message);
      else if (result.status !== 'cancelled')
        setContentError('AI 초안 응답을 확인하지 못했습니다.');
    } catch {
      if (request === contentRequest.current)
        setContentError('AI 생성을 실행하지 못했습니다. 앱을 완전히 종료한 뒤 다시 실행하세요.');
    } finally {
      contentPending.current = false;
      if (request === contentRequest.current) setGeneratingContent(false);
    }
  }
  async function openContent(postKey: string) {
    if (!aiContentEnabled || contentPending.current) return;
    contentPending.current = true;
    const request = ++contentRequest.current;
    setContentPostKey(postKey);
    setContentDraft(null);
    setContentError(null);
    setGeneratingContent(true);
    try {
      const saved = await window.threadsMedia.loadContent({ postKey });
      if (request !== contentRequest.current) return;
      if (saved.status === 'generated') {
        setContentDraft(saved.draft);
        setGeneratingContent(false);
        contentPending.current = false;
      } else if (saved.status === 'empty') await runContent(postKey, 'en', request);
      else {
        setContentError(
          saved.status === 'error' ? saved.problem.message : 'AI 초안을 열지 못했습니다.',
        );
        setGeneratingContent(false);
        contentPending.current = false;
      }
    } catch {
      contentPending.current = false;
      if (request === contentRequest.current) {
        setContentError('AI 기능을 불러오지 못했습니다. 앱을 완전히 종료한 뒤 다시 실행하세요.');
        setGeneratingContent(false);
      }
    }
  }
  async function closeContent() {
    ++contentRequest.current;
    setContentPostKey(null);
    await window.threadsMedia.cancelContent().catch(() => {});
    contentPending.current = false;
    setGeneratingContent(false);
  }
  async function generateCaption(
    input: GenerateCaptionInput,
  ): Promise<{ captions: string[]; translations?: string[] } | null> {
    if (!snapshot?.root) throw new Error('수집 폴더를 먼저 연결하세요.');
    const key = captionCacheKey(snapshot.root, input.postKey);
    if (captionPending.current) throw new Error('캡션을 생성하고 있습니다.');
    captionPending.current = true;
    const accountId = input.accountId ?? null;
    const context = captionSuggestionContext(
      accountId,
      accountPersona(accountId, daily.view.personas),
    );
    captionSuggestions.current.set(key, { language: input.language, context, captions: null });
    setGeneratingCaption(true);
    try {
      const response: unknown = await window.threadsMedia.generateCaption(input);
      const result = parseAICaptionResponse(response);
      if (result.status === 'error') throw new Error(result.problem.message);
      if (result.status !== 'generated') return null;
      const generated = {
        captions: [...result.captions],
        ...(result.translations ? { translations: [...result.translations] } : {}),
      };
      captionSuggestions.current.set(key, { language: input.language, context, ...generated });
      return generated;
    } finally {
      captionPending.current = false;
      setGeneratingCaption(false);
    }
  }
  async function generatePostComment(
    input: GeneratePostCommentInput,
  ): Promise<{ comments: string[]; translations?: string[] } | null> {
    // Comment and caption generation share the main process's one-at-a-time ChatGPT run.
    if (captionPending.current) throw new Error('캡션을 생성하고 있습니다.');
    captionPending.current = true;
    setGeneratingCaption(true);
    try {
      const response: unknown = await window.threadsMedia.generatePostComment(input);
      const result = parseAICommentResponse(response);
      if (result.status === 'error') throw new Error(result.problem.message);
      if (result.status !== 'generated') return null;
      return {
        comments: [...result.comments],
        ...(result.translations ? { translations: [...result.translations] } : {}),
      };
    } finally {
      captionPending.current = false;
      setGeneratingCaption(false);
    }
  }

  async function deleteMedia(input?: MediaDeleteInput) {
    if (deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setActionNotice(null);
    let deletionApplied = false;
    try {
      const result = input
        ? await window.threadsMedia.deleteMedia(input)
        : await window.threadsMedia.recoverDeletions();
      if (result.status === 'deleted') {
        deletionApplied = true;
        if (input?.kind === 'post' && snapshot?.root)
          captionSuggestions.current.delete(captionCacheKey(snapshot.root, input.postKey));
        setView(result.view);
        setPositions((previous) => {
          const next = { ...previous };
          for (const key of Object.keys(next)) {
            const updated = result.view.snapshot?.posts.find((post) => post.key === key);
            if (!updated) {
              delete next[key];
              continue;
            }
            const old = posts.find((post) => post.key === key);
            const originalItems = old ? postMedia(old) : [];
            const newItems = postMedia(updated);
            const oldIndex = Math.max(
              0,
              originalItems.findIndex((item) => item.ordinal === next[key]),
            );
            const original = originalItems[oldIndex];
            const preserved = newItems.find(
              (item) => original?.mediaId && item.mediaId === original.mediaId,
            );
            const replacement = preserved ?? newItems[Math.min(oldIndex, newItems.length - 1)];
            if (replacement) next[key] = replacement.ordinal;
            else delete next[key];
          }
          return next;
        });
        setActionNotice({
          error: !!result.view.error,
          message:
            result.view.error?.message ??
            (input
              ? input.kind === 'post'
                ? '수집에서 게시글을 삭제했습니다.'
                : '편집본을 삭제했습니다.'
              : '삭제 작업을 복구했습니다.'),
        });
      } else if (result.status === 'error') {
        setActionNotice({ error: true, message: result.problem.message });
      }
    } catch {
      setActionNotice({
        error: true,
        message: '삭제 결과를 확인하지 못했습니다. 새로고침해 상태를 확인하세요.',
      });
    } finally {
      deletePending.current = false;
      setDeleting(false);
      if (!deletionApplied)
        void window.threadsMedia
          .current()
          .then(setView)
          .catch(() => {});
    }
  }

  async function deletePostDraft(input: PostDraftActionInput) {
    if (deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setActionNotice(null);
    let deletionApplied = false;
    try {
      const result = await window.threadsMedia.deletePostDraft(input);
      if (result.status === 'deleted') {
        deletionApplied = true;
        setView(result.view);
        if (snapshot?.root)
          captionSuggestions.current.delete(captionCacheKey(snapshot.root, input.postKey));
        setRegistration((current) => (current?.postKey === input.postKey ? null : current));
        setPositions((current) => {
          const next = { ...current };
          delete next[`draft:${input.postKey}`];
          return next;
        });
        setActionNotice({
          error: !!result.view.error,
          message: result.view.error?.message ?? '등록한 게시글을 삭제했습니다.',
        });
      } else if (result.status === 'error') {
        setActionNotice({ error: true, message: result.problem.message });
      }
    } catch {
      setActionNotice({
        error: true,
        message: '삭제 결과를 확인하지 못했습니다. 새로고침해 상태를 확인하세요.',
      });
    } finally {
      deletePending.current = false;
      setDeleting(false);
      if (!deletionApplied)
        void window.threadsMedia
          .current()
          .then(setView)
          .catch(() => {});
    }
  }

  async function exportPost(postKey: string, expectedRevision?: number) {
    if (exportPending.current) return;
    exportPending.current = true;
    setExporting(postKey);
    setActionNotice(null);
    try {
      const result =
        expectedRevision === undefined
          ? await window.threadsMedia.exportPost(postKey)
          : await window.threadsMedia.exportPostDraft({ postKey, expectedRevision });
      if (result.status === 'saved')
        setActionNotice({ error: false, message: `${result.fileName} 저장 완료` });
      if (result.status === 'error')
        setActionNotice({ error: true, message: result.problem.message });
    } catch {
      setActionNotice({ error: true, message: 'ZIP을 저장하지 못했습니다. 다시 시도하세요.' });
    } finally {
      exportPending.current = false;
      setExporting(null);
      void window.threadsMedia
        .current()
        .then(setView)
        .catch(() => {});
    }
  }

  useEffect(() => {
    setAccount('');
    setSelected(null);
    setRegistration(null);
    setLibraryTab('source');
    setPositions({});
    setQuery('');
    setDateRange(defaultDateRange());
    resetList();
  }, [snapshot?.root]);
  const modeTabs = (
    <div className="mode-tabs" role="group" aria-label="업무 종류">
      <button type="button" aria-pressed={mode === 'daily'} onClick={() => setMode('daily')}>
        일상 {daily.loaded && <span>{daily.view.personas.length}</span>}
      </button>
      <button
        type="button"
        aria-pressed={mode === 'collection'}
        onClick={() => setMode('collection')}
      >
        수집 <span>{savedPosts.length}</span>
      </button>
    </div>
  );
  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-mark">
              <Icon name="grid" />
            </span>
            <h1>{TMM_DISPLAY_NAME}</h1>
          </div>
          <div className="actions">
            {mode === 'collection' && (
              <>
                <button
                  className="refresh-button"
                  onClick={() => {
                    setStatusRequest((n) => n + 1);
                    void act(() => window.threadsMedia.refresh());
                  }}
                  disabled={
                    busy ||
                    downloading ||
                    !!exporting ||
                    localMutation ||
                    (!snapshot && !view.error)
                  }
                >
                  <Icon name="refresh" />
                  {busy ? '읽는 중…' : '새로고침'}
                </button>
                <button
                  className={`download-button ${pendingPosts === 0 && !download.resumable && !downloadRecovery && !deletionRecovery ? 'is-empty' : 'primary'} ${pendingPosts > 0 && !downloading ? 'has-pending' : ''}`}
                  onClick={() => {
                    if (deletionRecovery) void deleteMedia();
                    else if (downloadRecovery)
                      void downloadAction(() => window.threadsMedia.recoverDownloads());
                    else setConfirmDownload(true);
                  }}
                  disabled={
                    busy ||
                    downloading ||
                    !!exporting ||
                    localMutation ||
                    (!deletionRecovery &&
                      !downloadRecovery &&
                      !download.resumable &&
                      pendingPosts === 0)
                  }
                >
                  <Icon name="download" />
                  {deletionRecovery
                    ? '삭제 작업 복구'
                    : downloadRecovery
                      ? '로컬 저장 복구'
                      : download.resumable
                        ? '이어서 다운로드'
                        : pendingPosts > 0
                          ? `다운로드 (${pendingPosts})`
                          : '다운로드'}
                </button>
              </>
            )}
            <AppAccountMenu
              displayName={displayName}
              disabled={
                !serviceAvailable ||
                accountBusy ||
                busy ||
                downloading ||
                !!exporting ||
                localMutation ||
                daily.working
              }
              onAccounts={() => setAccountsOpen(true)}
              onSettings={() => setSettingsOpen(true)}
              onChangePassword={onChangePassword}
              onSignOut={onSignOut}
            />
          </div>
        </div>
      </header>
      <main className="library-content">
        {mode === 'collection' ? (
          <>
            <div className="library-heading">
              {modeTabs}
              <p>
                {libraryTab === 'source'
                  ? '이미지와 영상을 한곳에서 살펴보세요.'
                  : '선택한 미디어와 캡션을 확인하고 수정하세요.'}
              </p>
              <div className="folder">
                <Icon name="folder" />
                <span title={snapshot?.root}>
                  {snapshot?.root ?? '연결된 수집 폴더가 없습니다'}
                </span>
              </div>
              {snapshot && (
                <span className="collection-updated">
                  {displayDate(snapshot.loadedAt)} {view.error ? '마지막 확인' : '갱신'}
                </span>
              )}
            </div>
            <div className="library-tabs-row">
              <div className="library-tabs" role="group" aria-label="게시글 목록 종류">
                <button
                  type="button"
                  aria-pressed={libraryTab === 'source'}
                  onClick={() => {
                    setLibraryTab('source');
                    setAccount('');
                    setSelected(null);
                    resetList();
                  }}
                >
                  수집 <span>{savedPosts.length}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={libraryTab === 'registered'}
                  onClick={() => {
                    setLibraryTab('registered');
                    setAccount('');
                    setSelected(null);
                    resetList();
                  }}
                >
                  등록 <span>{registeredPosts.length}</span>
                </button>
              </div>
              {libraryTab === 'registered' && (
                <button
                  type="button"
                  className="primary local-post-create"
                  disabled={
                    busy ||
                    downloading ||
                    !!exporting ||
                    localMutation ||
                    (!snapshot && !localPostRecovery) ||
                    (!!view.error && !localPostRecovery) ||
                    deletionRecovery ||
                    !!draftProblem
                  }
                  onClick={() => setLocalPostOpen(true)}
                >
                  <Icon name="plus" /> 등록
                </button>
              )}
            </div>
            <div className="toolbar">
              <div className="filters">
                <label className="sr-only" htmlFor="account">
                  계정 필터
                </label>
                <div className="select-field">
                  <select
                    id="account"
                    disabled={downloading}
                    value={account}
                    onChange={(e) => {
                      setAccount(e.target.value);
                      resetList();
                    }}
                  >
                    <option value="">전체 계정</option>
                    {accounts.map((value) => (
                      <option key={value} value={value}>
                        {value === ':local:' ? '직접 작성' : `@${value}`}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevron" />
                </div>
              </div>
              <div className="search-tools">
                <div className="search-field">
                  <Icon name="search" />
                  <input
                    aria-label="게시글 검색"
                    placeholder="캡션, 계정 검색"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      resetList();
                    }}
                  />
                  {query && (
                    <button
                      className="search-clear"
                      aria-label="검색어 지우기"
                      onClick={() => {
                        setQuery('');
                        resetList();
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  )}
                </div>
                <div
                  className="date-range"
                  role="group"
                  aria-label={
                    libraryTab === 'registered' ? '등록 게시글 수정일 범위' : '게시글 등록일 범위'
                  }
                >
                  <DatePicker
                    label={libraryTab === 'registered' ? '수정일 시작 날짜' : '등록일 시작 날짜'}
                    value={dateRange.from}
                    max={dateRange.to}
                    onChange={(from) => {
                      setDateRange((range) => ({ ...range, from }));
                      resetList();
                    }}
                  />
                  <span aria-hidden="true">~</span>
                  <DatePicker
                    label={libraryTab === 'registered' ? '수정일 종료 날짜' : '등록일 종료 날짜'}
                    value={dateRange.to}
                    min={dateRange.from}
                    onChange={(to) => {
                      setDateRange((range) => ({ ...range, to }));
                      resetList();
                    }}
                  />
                </div>
              </div>
            </div>
            {snapshot && (libraryTab === 'registered' || savedPosts.length > 0) ? (
              <section className="post-library" aria-label="게시글 목록">
                <div className="list-heading">
                  <span>{visible.length}개 게시글</span>
                  <span>최신순</span>
                </div>
                <div className="post-grid">
                  {shownPosts.map((post) =>
                    libraryTab === 'registered' ? (
                      <RegisteredPostCard
                        key={post.key}
                        post={post}
                        publication={latestPublication(threads.state, post.key, 'post')}
                        replyPublication={latestPublication(threads.state, post.key, 'reply')}
                        mobileStatus={
                          mobileStatuses?.libraryId === view.snapshot?.libraryId
                            ? mobileStatuses?.statuses.find(
                                (s) =>
                                  s.postKey === post.key &&
                                  s.draftCreatedAt === post.draft?.createdAt,
                              )
                            : undefined
                        }
                        ordinal={positions[`draft:${post.key}`]}
                        onChange={(ordinal) => changePosition(`draft:${post.key}`, ordinal)}
                        onOpen={() => setRegistration({ postKey: post.key, mode: 'view' })}
                        onDelete={() =>
                          void deletePostDraft({
                            postKey: post.key,
                            expectedRevision: post.draft!.revision,
                          })
                        }
                        onExport={() => void exportPost(post.key, post.draft!.revision)}
                        exporting={exporting === post.key}
                        actionsDisabled={
                          busy ||
                          downloading ||
                          !!exporting ||
                          localMutation ||
                          !!view.error ||
                          deletionRecovery ||
                          !!draftProblem ||
                          threads.working
                        }
                      />
                    ) : (
                      <PostCard
                        key={post.key}
                        post={post}
                        ordinal={positions[post.key]}
                        onChange={(ordinal) => changePosition(post.key, ordinal)}
                        onOpen={() => setSelected(post.key)}
                        onExport={() => void exportPost(post.key)}
                        onDeletePost={() => void deleteMedia({ kind: 'post', postKey: post.key })}
                        onDeleteEdit={(mediaId) =>
                          void deleteMedia({ kind: 'edit', postKey: post.key, mediaId })
                        }
                        deleteDisabled={
                          busy ||
                          downloading ||
                          !!exporting ||
                          localMutation ||
                          !!view.error ||
                          deletionRecovery
                        }
                        exporting={exporting === post.key}
                        exportDisabled={
                          busy ||
                          downloading ||
                          !!exporting ||
                          localMutation ||
                          !!view.error ||
                          deletionRecovery
                        }
                      />
                    ),
                  )}
                </div>
                {hasMore && (
                  <div ref={scrollSentinel} className="scroll-sentinel" aria-hidden="true" />
                )}
                {visible.length === 0 && (
                  <div className="empty">
                    <Icon name="search" />
                    <h3>
                      {libraryTab === 'registered' && registeredPosts.length === 0
                        ? '아직 등록한 게시글이 없습니다'
                        : '검색 결과가 없습니다'}
                    </h3>
                    <p>
                      {libraryTab === 'registered' && registeredPosts.length === 0
                        ? '등록 버튼으로 내 파일과 캡션을 등록하거나 수집 목록에서 작성하세요.'
                        : '다른 검색어, 계정 또는 날짜 범위로 다시 찾아보세요.'}
                    </p>
                    <button
                      onClick={() => {
                        setAccount('');
                        setQuery('');
                        setDateRange(defaultDateRange());
                        resetList();
                      }}
                      disabled={downloading}
                    >
                      필터 초기화
                    </button>
                  </div>
                )}
                <div className="list-controls">
                  {visible.length > 0 &&
                    (scrolling ? (
                      <span className="scroll-count" role="status">
                        {shownPosts.length} / {visible.length}개
                      </span>
                    ) : (
                      <Pagination
                        page={paginated.page}
                        totalPages={paginated.totalPages}
                        onChange={changePage}
                      />
                    ))}
                  <div className="select-field list-display-mode">
                    <select
                      aria-label="게시글 표시 방식"
                      value={listMode}
                      onChange={(event) =>
                        changeListMode(
                          event.target.value === 'scroll'
                            ? 'scroll'
                            : event.target.value === '24'
                              ? 24
                              : 12,
                        )
                      }
                    >
                      <option value={12}>12개</option>
                      <option value={24}>24개</option>
                      <option value="scroll">스크롤</option>
                    </select>
                    <Icon name="chevron" />
                  </div>
                </div>
              </section>
            ) : (
              <section className="empty welcome">
                <Icon name="layers" />
                <h2>
                  {busy
                    ? '수집 자료를 불러오고 있습니다'
                    : snapshot
                      ? '아직 저장한 게시글이 없습니다'
                      : '작업 폴더를 선택하세요'}
                </h2>
                <p>
                  {snapshot
                    ? pendingPosts > 0
                      ? '상단 다운로드 버튼을 눌러 이미지와 영상을 저장하세요.'
                      : '수집한 자료를 저장한 뒤 새로고침하세요.'
                    : '설정에서 수집 플러그인으로 준비한 작업 폴더를 선택하세요.'}
                </p>
                {!snapshot && (
                  <button
                    className="primary"
                    onClick={() => setSettingsOpen(true)}
                    disabled={busy || downloading || maintaining}
                  >
                    <Icon name="settings" />
                    설정 열기
                  </button>
                )}
              </section>
            )}
          </>
        ) : (
          <DailyBoard
            daily={daily}
            heading={modeTabs}
            serviceAvailable={serviceAvailable}
            onDialogOpenChange={setDailyDialogOpen}
          />
        )}
      </main>
      <footer>
        <span>{TMM_DISPLAY_NAME}</span>
        <span>내 컴퓨터에 저장된 자료</span>
      </footer>
      {detail && !registrationPost && !contentPost && (
        <PostDetailModal
          key={detail.key}
          post={detail}
          editDisabled={
            busy || downloading || !!exporting || localMutation || !!view.error || deletionRecovery
          }
          onRegister={() => {
            if (draftProblem) {
              setActionNotice({ error: true, message: draftProblem });
              return;
            }
            setRegistration({ postKey: detail.key, mode: detail.draft ? 'view' : 'edit' });
          }}
          onGenerateContent={aiContentEnabled ? () => void openContent(detail.key) : undefined}
          onEdit={saveMediaEdit}
          ordinal={positions[detail.key]}
          onChange={(ordinal) => changePosition(detail.key, ordinal)}
          onClose={() => setSelected(null)}
        />
      )}
      {aiContentEnabled && contentPost && (
        <AIContentModal
          post={contentPost}
          draft={contentDraft}
          working={generatingContent}
          error={contentError}
          onClose={() => void closeContent()}
          onGenerate={(language) => {
            if (contentPending.current) return;
            contentPending.current = true;
            const request = ++contentRequest.current;
            setGeneratingContent(true);
            setContentError(null);
            void runContent(contentPost.key, language, request);
          }}
          onCopy={async () => {
            const r = await window.threadsMedia.copyContentCaption({ postKey: contentPost.key });
            if (r.status === 'error') throw new Error(r.problem.message);
          }}
          onReveal={async () => {
            setContentError(null);
            try {
              const r = await window.threadsMedia.revealContent({ postKey: contentPost.key });
              if (r.status === 'error') setContentError(r.problem.message);
            } catch {
              setContentError('초안 폴더를 열지 못했습니다.');
            }
          }}
        />
      )}
      {registrationPost && registration && (
        <PostRegistrationModal
          key={`${snapshot?.root}:${registrationPost.key}`}
          post={registrationPost}
          draft={registrationPost.draft}
          mode={registration.mode}
          initialSuggestions={
            snapshot?.root
              ? captionSuggestions.current.get(captionCacheKey(snapshot.root, registrationPost.key))
              : undefined
          }
          personas={daily.view.personas}
          personasLoaded={daily.loaded}
          disabled={
            busy ||
            downloading ||
            !!exporting ||
            savingEdit ||
            deleting ||
            savingComment ||
            !!view.error ||
            deletionRecovery ||
            !!draftProblem ||
            threads.working
          }
          onSaveComment={savePostComment}
          commentProblem={
            view.error?.code === 'comment_refresh_failed'
              ? view.error.message
              : snapshot?.warnings.find((warning) => warning.code === 'comments_unavailable')
                  ?.message
          }
          onDelete={() => {
            if (registrationPost.draft)
              void deletePostDraft({
                postKey: registrationPost.key,
                expectedRevision: registrationPost.draft.revision,
              });
          }}
          onExport={() => {
            if (registrationPost.draft)
              void exportPost(registrationPost.key, registrationPost.draft.revision);
          }}
          exporting={exporting === registrationPost.key}
          threads={threads}
          mobileEnabled={serviceAvailable}
          mobileScope={snapshot?.libraryId ?? snapshot?.root ?? ''}
          onMobileWorking={setSendingMobile}
          onSave={savePostDraft}
          onGenerate={generateCaption}
          onGenerateComment={generatePostComment}
          onCancelGeneration={() => window.threadsMedia.answerAiWork('cancel')}
          onClose={() => setRegistration(null)}
        />
      )}
      {localPostOpen && (
        <LocalPostModal
          onSave={createLocalPost}
          onClose={() => {
            setLocalPostOpen(false);
            if (localPostRecovery) void act(() => window.threadsMedia.current());
          }}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          threads={threads}
          enabled={
            serviceAvailable &&
            !busy &&
            !downloading &&
            !exporting &&
            !(savingEdit || deleting || savingComment || savingDraft || generatingCaption)
          }
          onClose={() => setSettingsOpen(false)}
          onWorking={setMaintaining}
          onResult={(updated) => {
            setView(updated);
            setSelected(null);
            setRegistration(null);
            captionSuggestions.current.clear();
          }}
        />
      )}
      {accountsOpen && (
        <AccountManagementModal
          enabled={serviceAvailable && !busy && !downloading && !exporting && !localMutation}
          onClose={() => setAccountsOpen(false)}
        />
      )}
      <DownloadOverlay view={download} starting={startingDownload} />
      {confirmDownload && (
        <DownloadConfirmation
          resuming={!!download.resumable}
          onCancel={() => setConfirmDownload(false)}
          onConfirm={() => {
            setConfirmDownload(false);
            void startDownloads();
          }}
        />
      )}
      <PendingReleaseNotes />
      {/* The last dialog of the page: toasts go to the last one that is open. */}
      <AiWorkLayer onSettings={() => setSettingsOpen(true)} />
    </div>
  );
}
