import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Attachment } from '../shared/contracts';
import {
  dailyMode,
  type DailyMedia,
  type DailyPersona,
  type DailyPost,
  type DailyPostKind,
  type DailyUpload,
  type SaveDailyPersonaInput,
} from '../shared/daily';
import type { ManagedThreadsAccountRow } from '../shared/managed-threads';
import { Icon } from './Icon';
import { MediaCarousel } from './MediaCarousel';
import { DailyPersonaDialog } from './DailyPersonaDialog';
import { DailyPostDialog } from './DailyPostDialog';
import { DailyRepliesDialog } from './DailyRepliesDialog';
import { PersonaPlacesDialog } from './PersonaPlacesDialog';
import { PersonDialog } from './PersonDialog';
import { PlaceDialog } from './PlaceDialog';
import { PostImagesDialog } from './PostImagesDialog';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { MentManagerModal } from './MentManagerModal';
import { useToast } from './toast';
import { useManagedThreads } from './use-managed-threads';
import type { DailyState } from './use-daily';
import { usePersonaImages } from './use-persona-images';
import { personaImageState, type PersonaImageState } from './persona-image-model';
import {
  dailyAccountName,
  dailyAccountRow,
  dailyAnswerBadges,
  dailyAutoRunLine,
  dailyColumnCount,
  dailyDay,
  dailyInitial,
  dailyModeControl,
  dailyNoteLabel,
  dailySendBlock,
  dailyTime,
  dailyWindow,
  groupDailyPosts,
} from './daily-model';
import './daily.css';
import './mobile-publications.css';
import './managed-threads.css';

const COLUMN_MIN_WIDTH = 300;
const COLUMN_GAP = 16;
/** Room left before a chip the strip stops at, so the shown group keeps its border. */
const STRIP_EDGE = 6;
/** Names an arrow press moves the strip by. */
const STRIP_STEP = 3;
const avatarColors = ['#5c5ed6', '#0f766e', '#b45309', '#be185d'];
const CANCEL_WARNING =
  '휴대폰이 이미 등록을 시도한 글입니다. 취소해도 Threads에 올라갔을 수 있으니 Threads 앱에서 확인하세요. 이미 보낸 요청은 취소되지 않습니다.';

type Dialog =
  | { kind: 'persona'; personaId: string | null }
  | { kind: 'post'; postId: string }
  | { kind: 'write'; personaId: string }
  | { kind: 'cancel'; postId: string }
  /** `madeWithAi` is "AI 정보 표시", off whenever the window opens (2026-12-07). */
  | { kind: 'send'; postId: string; madeWithAi: boolean }
  | { kind: 'replies'; postId: string }
  | { kind: 'delete'; postId: string }
  | { kind: 'ments' }
  /** 인물 정하기, 인물·장소 and 이미지 생성 of a persona in image mode (2026-12-07). */
  | { kind: 'places' | 'images'; personaId: string }
  /** `again`: opened from 인물·장소, and goes back there. */
  | { kind: 'person'; personaId: string; again?: boolean }
  /** 장소 추가, and the window it goes back to. */
  | { kind: 'place'; personaId: string; from: 'places' | 'images' };

export function DailyBoard({
  daily,
  heading,
  serviceAvailable,
  onDialogOpenChange,
}: {
  daily: DailyState;
  serviceAvailable: boolean;
  /** The collection/daily mode tabs, shown where the page title would be. */
  heading: ReactNode;
  onDialogOpenChange(open: boolean): void;
}) {
  const accounts = useManagedThreads(serviceAvailable);
  const notify = useToast();
  const { personas, posts } = daily.view;
  const images = usePersonaImages(
    serviceAvailable &&
      personas.some((persona) => (daily.modes[persona.id] ?? dailyMode(persona)) === 'image'),
  );
  // A persona the shown page holds; the page is its fixed group of `columns` (dailyWindow).
  const [start, setStart] = useState(0);
  const [columns, setColumns] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const [upload, setUpload] = useState<DailyUpload | null>(null);
  useEffect(() => window.threadsMedia.onDailyUpload(setUpload), []);
  const { refresh } = daily;
  const { synchronize } = accounts;
  useEffect(() => {
    void refresh();
    const onFocus = () => {
      void refresh();
      void synchronize();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh, synchronize]);
  useLayoutEffect(() => {
    const element = board.current;
    if (!element) return;
    const measure = () =>
      setColumns(dailyColumnCount(element.clientWidth, COLUMN_MIN_WIDTH, COLUMN_GAP));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const shown = dailyWindow(start, personas.length, columns);
  // 2026-11-25 (the user's call): the arrows move the strip of names, not the shown page; a name
  // pressed there shows its group.
  const strip = useRef<HTMLDivElement>(null);
  /** Where an arrow press is still taking the strip; cleared when the strip stops. */
  const stripTarget = useRef<number | null>(null);
  const [stripEnds, setStripEnds] = useState({ left: false, right: false });
  const measureStrip = useCallback(() => {
    const element = strip.current;
    if (!element) return;
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setStripEnds((now) => (now.left === left && now.right === right ? now : { left, right }));
  }, []);
  // Chips come, go and change width with renders; the observer catches a resized window.
  useLayoutEffect(() => measureStrip());
  const hasPersonas = personas.length > 0;
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const observer = new ResizeObserver(measureStrip);
    observer.observe(element);
    const settled = () => {
      stripTarget.current = null;
    };
    element.addEventListener('scrollend', settled);
    return () => {
      observer.disconnect();
      element.removeEventListener('scrollend', settled);
    };
  }, [measureStrip, hasPersonas]);
  // A new page (a pressed name, a new persona) brings its names into the strip's view.
  useLayoutEffect(() => {
    const element = strip.current;
    const group = element?.querySelector<HTMLElement>('.daily-strip-shown');
    if (!element || !group) return;
    const left =
      group.getBoundingClientRect().left -
      element.getBoundingClientRect().left +
      element.scrollLeft;
    const right = left + group.offsetWidth;
    if (left < element.scrollLeft || right - left > element.clientWidth)
      element.scrollTo({ left: left - STRIP_EDGE, behavior: 'smooth' });
    else if (right > element.scrollLeft + element.clientWidth)
      element.scrollTo({ left: right - element.clientWidth + STRIP_EDGE, behavior: 'smooth' });
  }, [shown.start]);
  /** Moves the strip three names over (2026-11-25, the user's call), a name at its left edge. */
  function moveStrip(direction: 1 | -1) {
    const element = strip.current;
    if (!element) return;
    const origin = element.getBoundingClientRect().left - element.scrollLeft;
    const lefts = [...element.querySelectorAll<HTMLElement>('.daily-chip')].map(
      (chip) => chip.getBoundingClientRect().left - origin,
    );
    // A second press while the strip still glides counts from where the first one goes.
    const from = stripTarget.current ?? element.scrollLeft;
    const first = lefts.findIndex((left) => left >= from);
    const index = Math.min(
      lefts.length - 1,
      Math.max(0, (first < 0 ? lefts.length - 1 : first) + direction * STRIP_STEP),
    );
    const max = element.scrollWidth - element.clientWidth;
    const left = index === 0 ? 0 : Math.min(max, Math.max(0, lefts[index] - STRIP_EDGE));
    if (Math.abs(left - element.scrollLeft) < 1) return;
    stripTarget.current = left;
    element.scrollTo({ left, behavior: 'smooth' });
  }
  const dialogPersona =
    dialog?.kind === 'persona' && dialog.personaId
      ? (personas.find((persona) => persona.id === dialog.personaId) ?? null)
      : null;
  const dialogPost =
    dialog?.kind === 'post' ||
    dialog?.kind === 'cancel' ||
    dialog?.kind === 'send' ||
    dialog?.kind === 'replies' ||
    dialog?.kind === 'delete'
      ? (posts.find((post) => post.id === dialog.postId) ?? null)
      : null;
  const postPersona = personas.find(
    (persona) =>
      persona.id === (dialog?.kind === 'write' ? dialog.personaId : dialogPost?.personaId),
  );
  const imagePersona =
    dialog?.kind === 'person' ||
    dialog?.kind === 'places' ||
    dialog?.kind === 'images' ||
    dialog?.kind === 'place'
      ? personas.find((persona) => persona.id === dialog.personaId)
      : undefined;
  const closeDialog = () => setDialog(null);
  const closeReplies = () => {
    daily.closeReplies();
    setDialog(null);
  };
  let dialogElement: ReactNode = null;
  if (dialog?.kind === 'persona' && (dialog.personaId === null || dialogPersona)) {
    dialogElement = (
      <DailyPersonaDialog
        persona={dialogPersona}
        personas={personas}
        posts={posts}
        rows={accounts.accounts}
        accountsLoaded={accounts.loaded}
        busy={daily.busy}
        onSave={(input) => savePersona(input)}
        onDelete={() => daily.deletePersona(dialogPersona!.id)}
        onClose={closeDialog}
      />
    );
  } else if (dialog?.kind === 'post' && dialogPost?.state === 'draft' && postPersona) {
    dialogElement = (
      <DailyPostDialog
        post={dialogPost}
        persona={postPersona}
        busy={daily.busy}
        mediaReady={daily.view.mediaReady}
        onCaption={(media, selectionId) => daily.writeCaption(dialogPost.id, media, selectionId)}
        onSave={(text, _fromKorean, topic, media, selectionId, postKind, translation) =>
          daily.savePost(dialogPost.id, text, topic, media, selectionId, postKind, translation)
        }
        onClose={closeDialog}
      />
    );
  } else if (dialog?.kind === 'write' && postPersona) {
    dialogElement = (
      <DailyPostDialog
        post={null}
        persona={postPersona}
        busy={daily.busy}
        composing={daily.composing}
        mediaReady={daily.view.mediaReady}
        onSave={(text, fromKorean, topic, media, selectionId, postKind) =>
          daily.addPost(postPersona.id, text, fromKorean, topic, media, selectionId, postKind)
        }
        onClose={closeDialog}
      />
    );
  } else if (dialog?.kind === 'cancel' && dialogPost?.state === 'waiting') {
    dialogElement = (
      <ManagedThreadsActionDialog
        title="보내기 취소"
        busy={daily.busy}
        confirmation
        onClose={closeDialog}
      >
        <div className="managed-threads-confirm-copy">
          <p>{CANCEL_WARNING}</p>
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          <button type="button" disabled={daily.busy} onClick={closeDialog}>
            돌아가기
          </button>
          <button
            type="button"
            className="managed-threads-danger-primary"
            disabled={daily.busy}
            onClick={() =>
              void daily.cancel({ postId: dialogPost.id, abandon: true }).then(closeDialog)
            }
          >
            {daily.busy ? '취소하는 중…' : '보내기 취소'}
          </button>
        </div>
      </ManagedThreadsActionDialog>
    );
  } else if (dialog?.kind === 'send' && dialogPost?.state === 'draft' && postPersona) {
    // 2026-11-18, the user's call: a draft is not sent by one click; the account and text are
    // shown first, like the send dialog of a collected post.
    const row = dailyAccountRow(postPersona.accountId, accounts.accounts);
    dialogElement = (
      <ManagedThreadsActionDialog
        title="모바일로 보내기"
        busy={daily.busy}
        confirmation
        onClose={closeDialog}
      >
        <div className="mobile-publication-dialog-body">
          <p className="mobile-publication-account-field">
            <span className="mobile-publication-account-label">보낼 계정</span>
            <strong>
              {row ? dailyAccountName(row) : '계정 없음'} ({postPersona.name})
            </strong>
          </p>
          {dialogPost.text && <p className="daily-send-text">{dialogPost.text}</p>}
          {dialogPost.media.length > 0 && (
            <>
              <p>첨부 {dialogPost.media.length}개</p>
              <label className="daily-send-ai">
                <input
                  type="checkbox"
                  checked={dialog.madeWithAi}
                  disabled={daily.busy}
                  onChange={(event) => setDialog({ ...dialog, madeWithAi: event.target.checked })}
                />
                AI 정보 표시
              </label>
            </>
          )}
          <p>
            이 글을 휴대폰 대기로 보냅니다. 등록 기한은 7일이며, 실제 등록은 이 계정의 휴대폰에서
            합니다.
          </p>
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          <button type="button" disabled={daily.busy} onClick={closeDialog}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={daily.busy}
            onClick={() => void daily.send(dialogPost.id, dialog.madeWithAi).then(closeDialog)}
          >
            {upload?.postId === dialogPost.id
              ? `첨부 올리는 중 ${upload.done}/${upload.total}`
              : daily.busy
                ? '보내는 중…'
                : '이 계정으로 보내기'}
          </button>
        </div>
      </ManagedThreadsActionDialog>
    );
  } else if (dialog?.kind === 'replies' && dialogPost?.state === 'published' && postPersona) {
    const row = dailyAccountRow(postPersona.accountId, accounts.accounts);
    dialogElement = (
      <DailyRepliesDialog
        post={dialogPost}
        persona={postPersona}
        daily={daily}
        account={row ? dailyAccountName(row) : '계정 없음'}
        sendBlock={dailySendBlock(postPersona, accounts.accounts, accounts.loaded)}
        onClose={closeReplies}
      />
    );
  } else if (dialog?.kind === 'delete' && dialogPost?.state === 'published') {
    dialogElement = (
      <ManagedThreadsActionDialog
        title="등록 완료 글 삭제"
        busy={daily.busy}
        confirmation
        onClose={closeDialog}
      >
        <div className="managed-threads-confirm-copy">
          <p>
            이 PC에서 등록 완료 글을 지웁니다. Threads에 올라간 글과 휴대폰의 기록은 그대로입니다.
          </p>
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          <button type="button" disabled={daily.busy} onClick={closeDialog}>
            돌아가기
          </button>
          <button
            type="button"
            className="managed-threads-danger-primary"
            disabled={daily.busy}
            onClick={() => void daily.deletePost(dialogPost.id).then(closeDialog)}
          >
            {daily.busy ? '삭제하는 중…' : '삭제'}
          </button>
        </div>
      </ManagedThreadsActionDialog>
    );
  } else if (dialog?.kind === 'ments') {
    dialogElement = <MentManagerModal onClose={closeDialog} />;
  } else if (imagePersona) {
    const personaId = imagePersona.id;
    const addPlace = (from: 'places' | 'images') => () =>
      setDialog({ kind: 'place', personaId, from });
    const shared = { persona: imagePersona, images };
    if (dialog?.kind === 'person') {
      const leave = dialog.again ? () => setDialog({ kind: 'places', personaId }) : closeDialog;
      dialogElement = (
        <PersonDialog
          {...shared}
          daily={daily}
          again={dialog.again}
          onSaved={leave}
          onClose={leave}
        />
      );
    } else if (dialog?.kind === 'place') {
      const back = () => setDialog({ kind: dialog.from, personaId });
      dialogElement = <PlaceDialog {...shared} daily={daily} onSaved={back} onClose={back} />;
    } else if (dialog?.kind === 'images')
      dialogElement = (
        <PostImagesDialog
          {...shared}
          daily={daily}
          onAddPlace={addPlace('images')}
          onClose={closeDialog}
        />
      );
    else
      dialogElement = (
        <PersonaPlacesDialog
          {...shared}
          onPerson={() => setDialog({ kind: 'person', personaId, again: true })}
          onAddPlace={addPlace('places')}
          onClose={closeDialog}
        />
      );
  }
  const dialogOpen = dialogElement !== null;
  useEffect(() => {
    onDialogOpenChange(dialogOpen);
  }, [dialogOpen, onDialogOpenChange]);
  useEffect(() => () => onDialogOpenChange(false), [onDialogOpenChange]);

  async function savePersona(input: SaveDailyPersonaInput) {
    const before = new Set(personas.map((persona) => persona.id));
    const saved = await daily.savePersona(input);
    if (saved && !input.personaId) {
      const next = daily.getSnapshot().view.personas;
      const index = next.findIndex((persona) => !before.has(persona.id));
      if (index >= 0) setStart(index);
    }
    return saved;
  }
  function openReplies(post: DailyPost) {
    setDialog({ kind: 'replies', postId: post.id });
    // A window whose replies could not be read closes; the toast says why.
    void daily.openReplies(post.id).then((read) => {
      if (!read)
        setDialog((open) => (open?.kind === 'replies' && open.postId === post.id ? null : open));
    });
  }
  function cancelSend(post: DailyPost) {
    if (post.started) setDialog({ kind: 'cancel', postId: post.id });
    else void daily.cancel({ postId: post.id });
  }

  return (
    <>
      <div className="daily-heading">
        <div className="daily-heading-copy">
          {heading}
          <p>페르소나마다 일상 글을 만들고 휴대폰으로 보내세요.</p>
        </div>
        <div className="daily-heading-actions">
          <button
            type="button"
            className="daily-ment-button"
            onClick={() => setDialog({ kind: 'ments' })}
          >
            <Icon name="layers" />
            멘트 관리
          </button>
          <button
            type="button"
            className="primary daily-add-persona"
            disabled={!daily.loaded}
            onClick={() => setDialog({ kind: 'persona', personaId: null })}
          >
            <Icon name="plus" />
            페르소나
          </button>
        </div>
      </div>
      {daily.view.unsyncedPersonas > 0 && (
        <p className="daily-sync-note" role="status">
          서버에서 확인하지 못한 페르소나가 {daily.view.unsyncedPersonas}개 있습니다. 휴대폰에는
          보이지 않을 수 있습니다.
        </p>
      )}
      {personas.length > 0 && (
        <div className="daily-strip-row">
          <button
            type="button"
            className="daily-arrow"
            aria-label="페르소나 목록 왼쪽으로"
            disabled={!stripEnds.left}
            onClick={() => moveStrip(-1)}
          >
            <Icon name="left" />
          </button>
          <div
            ref={strip}
            className="daily-strip"
            role="group"
            aria-label="페르소나 목록"
            onScroll={measureStrip}
          >
            {personas.slice(0, shown.start).map((persona, index) => (
              <PersonaChip
                key={persona.id}
                persona={persona}
                daily={daily}
                onClick={() => setStart(index)}
              />
            ))}
            <div className="daily-strip-shown">
              {personas.slice(shown.start, shown.end).map((persona, offset) => (
                <PersonaChip
                  key={persona.id}
                  persona={persona}
                  daily={daily}
                  color={avatarColors[(shown.start + offset) % avatarColors.length]}
                  shown
                  onClick={() => {}}
                />
              ))}
            </div>
            {personas.slice(shown.end).map((persona, offset) => (
              <PersonaChip
                key={persona.id}
                persona={persona}
                daily={daily}
                onClick={() => setStart(shown.end + offset)}
              />
            ))}
          </div>
          <button
            type="button"
            className="daily-arrow"
            aria-label="페르소나 목록 오른쪽으로"
            disabled={!stripEnds.right}
            onClick={() => moveStrip(1)}
          >
            <Icon name="right" />
          </button>
        </div>
      )}
      <div ref={board} className="daily-board">
        {personas.length > 0 ? (
          <div
            className="daily-columns"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {personas.slice(shown.start, shown.end).map((persona, offset) => (
              <PersonaColumn
                key={persona.id}
                persona={persona}
                color={avatarColors[(shown.start + offset) % avatarColors.length]}
                daily={daily}
                rows={accounts.accounts}
                accountsLoaded={accounts.loaded}
                upload={upload}
                onSettings={() => setDialog({ kind: 'persona', personaId: persona.id })}
                onWrite={() => setDialog({ kind: 'write', personaId: persona.id })}
                images={personaImageState(persona, images.saved, images.problem)}
                onPerson={() => setDialog({ kind: 'person', personaId: persona.id })}
                onPlaces={() => setDialog({ kind: 'places', personaId: persona.id })}
                onImage={() => {
                  if (daily.view.mediaReady) setDialog({ kind: 'images', personaId: persona.id });
                  else
                    notify({
                      error: true,
                      message: '설정에서 작업 폴더를 지정하면 이미지를 만들 수 있습니다.',
                    });
                }}
                onReloadImages={() => {
                  // A persona the server lacks is sent there as the board is read.
                  void refresh();
                  void images.refresh();
                }}
                onEdit={(post) => setDialog({ kind: 'post', postId: post.id })}
                onSend={(post) => setDialog({ kind: 'send', postId: post.id, madeWithAi: false })}
                onCancel={cancelSend}
                onReplies={openReplies}
                onDelete={(post) => setDialog({ kind: 'delete', postId: post.id })}
              />
            ))}
          </div>
        ) : (
          <section className="empty welcome daily-empty">
            <Icon name="layers" />
            <h2>{daily.loaded ? '아직 페르소나가 없습니다' : '일상 정보를 불러오고 있습니다'}</h2>
            <p>페르소나를 만들고 계정을 연동하면 그 사람의 일상 글을 여기서 만들 수 있습니다.</p>
            <button
              type="button"
              className="primary"
              disabled={!daily.loaded}
              onClick={() => setDialog({ kind: 'persona', personaId: null })}
            >
              <Icon name="plus" />
              페르소나 만들기
            </button>
          </section>
        )}
      </div>
      {dialogElement}
    </>
  );
}

/** A daily attachment in the shape the card carousel takes; a file not found shows as such. */
function dailyAttachments(media: DailyMedia[]): Attachment[] {
  return media.map((file, index) => ({
    ordinal: index + 1,
    kind: file.kind,
    addressStatus: '',
    observedAt: null,
    status: file.url ? 'saved' : 'unavailable',
    reason: file.url ? null : 'daily_media_missing',
    mediaId: file.id,
    localUrl: file.url,
  }));
}
/**
 * The attachments at the top of a card, when the post has any. A draft's open 초안 수정 like its
 * body, and its videos play there; cards with nothing to open play videos in place.
 */
function DailyCardMedia({
  media,
  onOpen,
  openDisabled = false,
}: {
  media: DailyMedia[];
  onOpen?(): void;
  openDisabled?: boolean;
}) {
  const [ordinal, setOrdinal] = useState(1);
  if (!media.length) return null;
  return (
    <MediaCarousel
      items={dailyAttachments(media)}
      ordinal={ordinal}
      onChange={setOrdinal}
      label="첨부 이미지·영상"
      onOpen={onOpen}
      openLabel="초안 수정"
      openDisabled={openDisabled}
      controls={!onOpen}
      missing={{ label: '파일 없음', detail: '작업 폴더에서 이 첨부 파일을 찾지 못했습니다.' }}
    />
  );
}
/** Where a post's send button is while its attachments go up. */
function DailyUploading({ upload }: { upload: DailyUpload }) {
  return (
    <span className="daily-card-upload" role="status">
      첨부 올리는 중 {upload.done}/{upload.total}
    </span>
  );
}

const postKindNames: Record<DailyPostKind, string> = { daily: '일상', ad: '광고', image: '이미지' };
/** A post's kind as a mark on its card (2026-12-01), each in its own color. */
function DailyKind({ post }: { post: DailyPost }) {
  if (post.postKind === null) return null;
  return (
    <span className={`daily-card-kind is-${post.postKind}`}>{postKindNames[post.postKind]}</span>
  );
}
/** The top line of a card: its kind on the left and, where it can be deleted, the trash. */
function DailyCardHead({
  post,
  deleteLabel,
  deleteDisabled = false,
  onDelete,
}: {
  post: DailyPost;
  deleteLabel?: string;
  deleteDisabled?: boolean;
  onDelete?: () => void;
}) {
  if (post.postKind === null && !onDelete) return null;
  return (
    <div className="daily-card-head">
      <DailyKind post={post} />
      {onDelete && (
        <button
          type="button"
          className="daily-icon-button"
          aria-label={deleteLabel}
          disabled={deleteDisabled}
          onClick={onDelete}
        >
          <Icon name="trash" />
        </button>
      )}
    </div>
  );
}
/** A post's topic as Threads shows a community tag: its three-dot mark and blue text. */
function DailyTopic({ topic }: { topic: string }) {
  return (
    <p className="daily-card-topic">
      <svg viewBox="0 0 12 12" width="8" height="8" aria-hidden="true">
        <circle cx="3.2" cy="6" r="2.4" />
        <circle cx="8.6" cy="2.8" r="1.7" />
        <circle cx="8.9" cy="8.9" r="1.7" />
      </svg>
      {topic}
    </p>
  );
}
function PersonaChip({
  persona,
  daily,
  color,
  shown = false,
  onClick,
}: {
  persona: DailyPersona;
  daily: DailyState;
  color?: string;
  shown?: boolean;
  onClick(): void;
}) {
  const drafts = daily.view.posts.filter(
    (post) => post.personaId === persona.id && post.state === 'draft',
  ).length;
  const badge =
    daily.generatingPersonaId === persona.id ? '생성 중' : drafts > 0 ? `초안 ${drafts}` : null;
  return (
    <button
      type="button"
      className={`daily-chip ${shown ? 'is-shown' : ''}`}
      aria-current={shown ? 'true' : undefined}
      onClick={onClick}
    >
      <span className="daily-avatar is-small" style={color ? { background: color } : undefined}>
        {dailyInitial(persona.name)}
      </span>
      {persona.name}
      {badge && <span className="daily-chip-badge">{badge}</span>}
    </button>
  );
}

function PersonaColumn({
  persona,
  color,
  daily,
  rows,
  accountsLoaded,
  upload,
  images,
  onSettings,
  onWrite,
  onPerson,
  onPlaces,
  onImage,
  onReloadImages,
  onEdit,
  onSend,
  onCancel,
  onReplies,
  onDelete,
}: {
  persona: DailyPersona;
  color: string;
  daily: DailyState;
  rows: ManagedThreadsAccountRow[];
  accountsLoaded: boolean;
  upload: DailyUpload | null;
  onSettings(): void;
  onWrite(): void;
  /** The persona's person and places, for a column in image mode. */
  images: PersonaImageState;
  onPerson(): void;
  onPlaces(): void;
  onImage(): void;
  onReloadImages(): void;
  onEdit(post: DailyPost): void;
  onSend(post: DailyPost): void;
  onCancel(post: DailyPost): void;
  onReplies(post: DailyPost): void;
  onDelete(post: DailyPost): void;
}) {
  const groups = groupDailyPosts(daily.view.posts, persona.id);
  const generating = daily.generatingPersonaId === persona.id;
  // 2026-11-23: what is still to go out and what is on Threads are two tabs; drafts come first.
  const [tab, setTab] = useState<'drafts' | 'published'>('drafts');
  const drafts = groups.drafts.length;
  const draftsBefore = useRef(drafts);
  // A new draft, written or being written, is shown where it lands.
  useEffect(() => {
    if (generating || drafts > draftsBefore.current) setTab('drafts');
    draftsBefore.current = drafts;
  }, [generating, drafts]);
  const freshReplies = groups.published.reduce((sum, post) => sum + (post.replies?.fresh ?? 0), 0);
  // ChatGPT writes one thing at a time, and no post is written or edited by hand meanwhile.
  const { writing } = daily;
  const empty =
    !generating && groups.drafts.length + groups.waiting.length + groups.published.length === 0;
  const row = dailyAccountRow(persona.accountId, rows);
  const sendBlock = dailySendBlock(persona, rows, accountsLoaded);
  // A press shows at once, before its save answers (2026-11-27).
  const mode = daily.modes[persona.id] ?? dailyMode(persona);
  const control = dailyModeControl(mode, empty, generating);
  const summary = persona.description
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' · ');
  return (
    <section className="daily-column" aria-label={persona.name}>
      <div className="daily-column-head">
        <div className="daily-persona">
          <span className="daily-avatar" style={{ background: color }}>
            {dailyInitial(persona.name)}
          </span>
          <div className="daily-persona-name">
            <div className="daily-persona-line">
              <strong>{persona.name}</strong>
              {/* The mode shows by the name and each press switches it (2026-11-27). */}
              <button
                type="button"
                className={`daily-mode-badge is-${mode}`}
                aria-label={`${persona.name} ${control.badge}. ${control.hint}`}
                title={control.hint}
                disabled={generating}
                onClick={() => void daily.setMode(persona.id, control.next)}
              >
                {control.badge}
              </button>
            </div>
            <span>{row ? dailyAccountName(row) : accountsLoaded ? '연동 계정 없음' : ''}</span>
          </div>
          <button
            type="button"
            className="daily-icon-button"
            aria-label={`${persona.name} 설정`}
            onClick={onSettings}
          >
            <Icon name="more" />
          </button>
        </div>
        {summary && (
          <p className="daily-persona-summary" title={persona.description}>
            {summary}
          </p>
        )}
        {mode === 'image' && images.kind === 'failed' && (
          <p className="persona-image-problem" role="status">
            {images.message}
          </p>
        )}
        <div className="daily-column-actions">
          {mode === 'image' ? (
            // Posts are written by hand in text mode only (2026-12-07). Images are made by the
            // server, so ChatGPT writing a post does not hold them up.
            <>
              <button
                type="button"
                className={`daily-generate ${images.kind === 'none' ? 'is-first' : 'is-plain'}`}
                disabled={images.kind === 'loading'}
                onClick={
                  images.kind === 'none'
                    ? onPerson
                    : images.kind === 'ready'
                      ? onPlaces
                      : onReloadImages
                }
              >
                {images.kind === 'loading' ? (
                  '불러오는 중…'
                ) : images.kind === 'failed' ? (
                  <>
                    <Icon name="refresh" />
                    새로고침
                  </>
                ) : (
                  <>
                    <Icon name="person" />
                    {images.kind === 'none' ? '인물 정하기' : '인물·장소'}
                  </>
                )}
              </button>
              <button
                type="button"
                className="daily-generate is-image"
                disabled={images.kind !== 'ready'}
                title={
                  images.kind === 'none' ? '인물을 정하면 이미지를 만들 수 있습니다.' : undefined
                }
                onClick={onImage}
              >
                <Icon name="sparkles" />
                {control.generate}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="daily-generate is-plain"
                disabled={!daily.loaded || daily.busy || writing}
                onClick={onWrite}
              >
                <Icon name="edit" />
                수동 작성
              </button>
              <button
                type="button"
                className={`daily-generate ${empty ? 'is-first' : ''}`}
                disabled={!daily.loaded || writing}
                onClick={() => void daily.generate(persona.id)}
              >
                {generating ? (
                  control.generate
                ) : (
                  <>
                    <Icon name="sparkles" />
                    {control.generate}
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
      {empty ? (
        <div className="daily-column-empty">이 페르소나의 글이 여기에 쌓입니다.</div>
      ) : (
        <>
          <div className="daily-post-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'drafts'}
              className={tab === 'drafts' ? 'is-active' : ''}
              onClick={() => setTab('drafts')}
            >
              초안 {drafts}
              {groups.waiting.length > 0 && (
                <span className="daily-post-tab-note">대기 {groups.waiting.length}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'published'}
              className={tab === 'published' ? 'is-active' : ''}
              onClick={() => setTab('published')}
            >
              등록 완료 {groups.published.length}
              {freshReplies > 0 && (
                <span className="daily-post-tab-fresh">새 댓글 {freshReplies}</span>
              )}
            </button>
          </div>
          <div className="daily-posts">
            {tab === 'drafts' && drafts + groups.waiting.length === 0 && !generating && (
              <div className="daily-column-empty">초안이 없습니다.</div>
            )}
            {tab === 'published' && groups.published.length === 0 && (
              <div className="daily-column-empty">등록 완료된 글이 없습니다.</div>
            )}
            {tab === 'drafts' && (groups.drafts.length > 0 || generating) && (
              <>
                {generating &&
                  [0, 1, 2].map((index) => (
                    <div key={index} className="daily-card-skeleton" aria-hidden="true">
                      <div />
                      <div />
                      <div />
                    </div>
                  ))}
                {groups.drafts.map((post) => (
                  <article key={post.id} className="daily-card">
                    <DailyCardHead
                      post={post}
                      deleteLabel="초안 삭제"
                      deleteDisabled={daily.busy}
                      onDelete={() => void daily.deletePost(post.id)}
                    />
                    <DailyCardMedia
                      media={post.media}
                      onOpen={() => onEdit(post)}
                      openDisabled={daily.busy || writing}
                    />
                    <button
                      type="button"
                      className="daily-card-text"
                      aria-label="초안 수정"
                      disabled={daily.busy || writing}
                      onClick={() => onEdit(post)}
                    >
                      {post.text || <span className="daily-card-no-text">본문 없음</span>}
                    </button>
                    {post.translation ? (
                      <p className="daily-card-translation">{post.translation}</p>
                    ) : daily.translatingPostId === post.id ? (
                      <p className="daily-card-translation">한국어 뜻 만드는 중…</p>
                    ) : (
                      persona.language !== 'ko' &&
                      post.text && (
                        <button
                          type="button"
                          className="daily-card-translate"
                          disabled={!daily.loaded || writing}
                          onClick={() => void daily.translate(post.id)}
                        >
                          한국어 뜻 보기
                        </button>
                      )
                    )}
                    {post.topic && <DailyTopic topic={post.topic} />}
                    <div className="daily-card-footer">
                      <span>{dailyTime(post.createdAt)}</span>
                      <div className="daily-card-actions">
                        {upload?.postId === post.id ? (
                          <DailyUploading upload={upload} />
                        ) : (
                          <button
                            type="button"
                            className="primary daily-card-send"
                            disabled={daily.busy || !!sendBlock}
                            title={sendBlock ?? undefined}
                            onClick={() => onSend(post)}
                          >
                            모바일로 보내기
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </>
            )}
            {tab === 'drafts' && groups.waiting.length > 0 && (
              <>
                <div className="daily-group-title">휴대폰 대기 {groups.waiting.length}</div>
                {groups.waiting.map((post) => {
                  const note = dailyNoteLabel(post.note);
                  return (
                    <article key={post.id} className="daily-card is-waiting">
                      <DailyKind post={post} />
                      <DailyCardMedia media={post.media} />
                      {post.text && <p className="daily-card-body">{post.text}</p>}
                      {post.translation && (
                        <p className="daily-card-translation">{post.translation}</p>
                      )}
                      {post.topic && <DailyTopic topic={post.topic} />}
                      <div className="daily-card-meta">
                        {post.sentAt && <span>{dailyTime(post.sentAt)} 보냄</span>}
                        {note && <span className="daily-card-note">{note}</span>}
                      </div>
                      <div className="daily-card-actions is-end">
                        <button type="button" disabled={daily.busy} onClick={() => onCancel(post)}>
                          보내기 취소
                        </button>
                        {upload?.postId === post.id ? (
                          <DailyUploading upload={upload} />
                        ) : (
                          post.note === 'unconfirmed' && (
                            <button
                              type="button"
                              className="primary daily-card-send"
                              disabled={daily.busy || !!sendBlock}
                              title={sendBlock ?? undefined}
                              onClick={() => void daily.send(post.id)}
                            >
                              다시 보내기
                            </button>
                          )
                        )}
                      </div>
                    </article>
                  );
                })}
              </>
            )}
            {tab === 'published' && groups.published.length > 0 && (
              <>
                {groups.published.map((post) => (
                  <article key={post.id} className="daily-card is-published">
                    <DailyCardHead
                      post={post}
                      deleteLabel="등록 완료 글 삭제"
                      deleteDisabled={daily.busy}
                      onDelete={() => onDelete(post)}
                    />
                    <DailyCardMedia media={post.media} />
                    {post.text && <p className="daily-card-body">{post.text}</p>}
                    {post.translation && (
                      <p className="daily-card-translation">{post.translation}</p>
                    )}
                    {post.topic && <DailyTopic topic={post.topic} />}
                    {post.autoRun && (
                      <p className="daily-card-auto-run">{dailyAutoRunLine(post.autoRun)}</p>
                    )}
                    <div className="daily-card-footer">
                      {/* 2026-12-01, the user's call: "보냄 | 댓글 조회" on the left, the reply
                          and answer marks at the right end. */}
                      <div className="daily-card-meta">
                        <span>{post.sentAt ? `${dailyDay(post.sentAt)} 보냄` : '등록 완료'}</span>
                        {post.replies && (
                          <>
                            <span className="daily-card-meta-bar" aria-hidden="true" />
                            <span className="daily-card-replies-time">
                              {dailyTime(post.replies.fetchedAt)} 댓글 조회
                            </span>
                            <span className="daily-card-replies-marks">
                              {post.replies.count > 0 ? (
                                // New replies take the badge's place until the window is opened.
                                <button
                                  type="button"
                                  className={`daily-card-replies ${post.replies.fresh > 0 ? 'is-fresh' : ''}`}
                                  onClick={() => onReplies(post)}
                                >
                                  {post.replies.fresh > 0
                                    ? `새 댓글 ${post.replies.fresh}`
                                    : `댓글 ${post.replies.count}`}
                                </button>
                              ) : (
                                <span className="daily-card-replies-none">댓글 없음</span>
                              )}
                              {dailyAnswerBadges(post.replies).map((badge) => (
                                <span key={badge} className="daily-card-note">
                                  {badge}
                                </span>
                              ))}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
