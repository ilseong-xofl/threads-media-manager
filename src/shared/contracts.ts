import type { AppAuthState } from './service-auth';
import type { ThreadsApiMethods } from './threads-api';
import type { ManagedThreadsMethods } from './managed-threads';
import type { DailyMethods } from './daily';
import type { MentMethods } from './ments';
import type { PersonaImageMethods } from './persona-images';
import type { ReleaseNote } from './release-notes';
import type {
  MobilePublicationMethods,
  MobilePublicationStatusesResult,
} from './mobile-publications';
export const MEDIA_SCHEME = 'threads-media';
export const IMPORT_MEDIA_SCHEME = 'threads-import';
/** Attachments of daily posts (2026-11-24): `threads-daily://file/<id>`. */
export const DAILY_MEDIA_SCHEME = 'threads-daily';
/** Main → renderer: upload progress of the daily post being sent (`DailyUpload | null`). */
export const DAILY_UPLOAD_PROGRESS = 'tmm:daily-upload:progress';
export const IPC = {
  getAuthState: 'tmm:auth:state',
  signIn: 'tmm:auth:sign-in',
  signOut: 'tmm:auth:sign-out',
  changePassword: 'tmm:auth:password',
  managedThreadsAccounts: 'tmm:managed-threads:list',
  deleteManagedThreadsAccount: 'tmm:managed-threads:delete',
  registerManagedThreadsAccount: 'tmm:managed-threads:register',
  replaceManagedThreadsToken: 'tmm:managed-threads:replace',
  updateManagedThreadsAccount: 'tmm:managed-threads:update',
  recheckManagedThreadsAccount: 'tmm:managed-threads:recheck',
  refreshManagedThreadsToken: 'tmm:managed-threads:refresh-token',
  retryManagedThreadsAccount: 'tmm:managed-threads:retry',
  unfixManagedThreadsAccount: 'tmm:managed-threads:unfix',
  mobilePublications: 'tmm:mobile-publications:list',
  mobilePublicationStatuses: 'tmm:mobile-publications:statuses',
  sendMobilePublication: 'tmm:mobile-publications:send',
  retryMobilePublication: 'tmm:mobile-publications:retry',
  cancelPendingMobilePublication: 'tmm:mobile-publications:cancel-pending',
  recallMobilePublication: 'tmm:mobile-publications:recall',
  daily: 'tmm:daily:state',
  saveDailyPersona: 'tmm:daily:persona-save',
  deleteDailyPersona: 'tmm:daily:persona-delete',
  setDailyPersonaMode: 'tmm:daily:persona-mode',
  generateDailyPosts: 'tmm:daily:generate',
  translateDailyPost: 'tmm:daily:translate',
  addDailyPost: 'tmm:daily:post-add',
  saveDailyPost: 'tmm:daily:post-save',
  deleteDailyPost: 'tmm:daily:post-delete',
  sendDailyPost: 'tmm:daily:send',
  writeDailyCaption: 'tmm:daily:caption',
  cancelDailySend: 'tmm:daily:cancel-send',
  dailyReplies: 'tmm:daily:replies',
  translateDailyReplies: 'tmm:daily:replies-translate',
  openDailyReplyLink: 'tmm:daily:reply-link',
  addDailyAnswer: 'tmm:daily:answer-add',
  saveDailyAnswer: 'tmm:daily:answer-save',
  deleteDailyAnswer: 'tmm:daily:answer-delete',
  sendDailyAnswers: 'tmm:daily:answers-send',
  cancelDailyAnswer: 'tmm:daily:answer-cancel',
  pickDailyMedia: 'tmm:daily:media-pick',
  addDailyMedia: 'tmm:daily:media-add',
  discardDailyMedia: 'tmm:daily:media-discard',
  // The people, places and images of personas (2026-12-07).
  personaImages: 'tmm:image:list',
  imageStudio: 'tmm:image:studio',
  makePersonCandidate: 'tmm:image:person-make',
  makePersonViews: 'tmm:image:person-views',
  remakePersonView: 'tmm:image:person-view-remake',
  deletePersonCandidate: 'tmm:image:person-delete',
  savePerson: 'tmm:image:person-save',
  makePlaceCandidate: 'tmm:image:place-make',
  previewPlace: 'tmm:image:place-preview',
  savePlace: 'tmm:image:place-save',
  renamePlace: 'tmm:image:place-rename',
  deletePlace: 'tmm:image:place-delete',
  pickImagePhoto: 'tmm:image:photo-pick',
  addImagePhoto: 'tmm:image:photo-add',
  removeImagePhoto: 'tmm:image:photo-remove',
  makeImage: 'tmm:image:make',
  changeImagePose: 'tmm:image:pose',
  saveImage: 'tmm:image:save',
  pickImages: 'tmm:image:pick',
  addImages: 'tmm:image:add',
  // Their drafts, and what ChatGPT writes for them one thing at a time, go the daily way.
  writeImageItems: 'tmm:daily:image-items',
  createImageDraft: 'tmm:daily:image-draft',
  ments: 'tmm:ments:list',
  saveMent: 'tmm:ments:save',
  deleteMent: 'tmm:ments:delete',
  capabilities: 'tmm:app:capabilities',
  reportUpdateBlocked: 'tmm:app:update-blocked',
  releaseNotes: 'tmm:app:release-notes',
  releaseNotesSeen: 'tmm:app:release-notes-seen',
  chatGptState: 'tmm:chatgpt:state',
  loginChatGpt: 'tmm:chatgpt:login',
  cancelChatGptLogin: 'tmm:chatgpt:cancel-login',
  logoutChatGpt: 'tmm:chatgpt:logout',
  current: 'tmm:collection:current',
  choose: 'tmm:collection:choose',
  refresh: 'tmm:collection:refresh',
  downloadStatus: 'tmm:download:status',
  downloadPrepare: 'tmm:download:prepare',
  downloadStart: 'tmm:download:start',
  downloadResume: 'tmm:download:resume',
  downloadRecover: 'tmm:download:recover',
  exportPost: 'tmm:post:export',
  saveMediaEdit: 'tmm:media:edit',
  deleteMedia: 'tmm:media:delete',
  recoverDeletions: 'tmm:media:delete-recover',
  savePostComment: 'tmm:post:comment',
  openPostLink: 'tmm:post:open-link',
  savePostDraft: 'tmm:post:draft',
  draftNote: 'tmm:post:draft-note',
  generatePostComment: 'tmm:post:comment-generate',
  pickLocalPostMedia: 'tmm:local-post:pick',
  addLocalPostMedia: 'tmm:local-post:add',
  createLocalPost: 'tmm:local-post:create',
  discardLocalPostMedia: 'tmm:local-post:discard',
  deletePostDraft: 'tmm:post:draft-delete',
  exportPostDraft: 'tmm:post:draft-export',
  generateCaption: 'tmm:caption:generate',
  cancelCaption: 'tmm:caption:cancel',
  generateContent: 'tmm:content:generate',
  loadContent: 'tmm:content:load',
  revealContent: 'tmm:content:reveal',
  cancelContent: 'tmm:content:cancel',
  copyContentCaption: 'tmm:content:copy-caption',
  libraryRoot: 'tmm:library:root',
  backupDatabase: 'tmm:library:backup',
  restoreDatabase: 'tmm:library:restore',
  reconnectLibrary: 'tmm:library:reconnect',
  threadsState: 'tmm:threads:state',
  connectThreads: 'tmm:threads:connect',
  disconnectThreads: 'tmm:threads:disconnect',
  connectFileServer: 'tmm:threads:file-server-connect',
  disconnectFileServer: 'tmm:threads:file-server-disconnect',
  publishThreadsPost: 'tmm:threads:publish-post',
  publishThreadsComment: 'tmm:threads:publish-comment',
  syncThreadsInsights: 'tmm:threads:sync',
  reconcileThreadsPublication: 'tmm:threads:reconcile',
} as const;
export interface Problem {
  code: string;
  message: string;
  source?: string;
}
export interface Attachment {
  ordinal: number;
  kind: 'image' | 'video';
  addressStatus: string;
  observedAt: string | null;
  status: 'not_downloaded' | 'saved' | 'unavailable' | 'review';
  reason: string | null;
  mediaId: string | null;
  localUrl: string | null;
  aiGenerated?: boolean;
  generationId?: string;
  editType?: 'crop' | 'capture' | 'trim';
  sourceMediaId?: string;
  createdAt?: string;
}
export interface Post {
  origin?: 'collected' | 'local';
  key: string;
  account: string;
  postId: string;
  originalUrl: string;
  publishedAt: string | null;
  collectedAt: string | null;
  observedAt: string | null;
  caption: string;
  captionStatus: string;
  captionObservedAt: string | null;
  attachmentStatus: string;
  runStatus: string;
  gapStatus: string;
  downloadExcluded?: boolean;
  sourceDeleted?: boolean;
  reasons: string[];
  source: string;
  attachments: Attachment[];
  edits?: Attachment[];
  aiImages?: Attachment[];
  comment?: PostComment;
  draft?: PostDraft;
}
export interface PostDraft {
  caption: string;
  mediaIds: string[];
  createdAt: string;
  updatedAt: string;
  revision: number;
}
export interface SavePostDraftInput {
  postKey: string;
  caption: string;
  mediaIds: string[];
  expectedRevision: number | null;
  /** The managed Threads account this post is written for (2026-11-18). */
  accountId: string;
  /** What the caption says in Korean, when it is an AI suggestion kept as generated. */
  translation: string | null;
}
export type PostDraftResult =
  | {
      status: 'saved';
      draft: PostDraft;
      view: CollectionView;
      /** False when the draft was saved but its account could not be recorded on this PC. */
      noteSaved: boolean;
    }
  | { status: 'error'; problem: Problem };
/**
 * What this PC remembers about a registered draft besides the draft itself: the account it is
 * written for and the Korean renderings of an AI caption and comment. It lives outside the
 * library database, per signed-in user, and is valid only for the draft revision (and comment)
 * it was saved with.
 */
export interface DraftNote {
  /** null: no account was recorded for this revision of the draft. */
  accountId: string | null;
  translation: string | null;
  commentTranslation: string | null;
}
export type DraftNoteResult =
  { status: 'ok'; note: DraftNote } | { status: 'error'; problem: Problem };
export interface LocalPostMedia {
  id: string;
  name: string;
  kind: 'image' | 'video';
  url: string;
}
export interface LocalPostMediaSelection {
  status: 'selected';
  selectionId: string;
  files: LocalPostMedia[];
}
export interface LocalPostMediaCurrent {
  selectionId: string;
  mediaIds: string[];
}
export type PickLocalPostMediaResult =
  LocalPostMediaSelection | { status: 'cancelled' } | { status: 'error'; problem: Problem };
export interface CreateLocalPostInput {
  selectionId: string;
  mediaIds: string[];
  caption: string;
}
export type CreateLocalPostResult =
  | { status: 'saved'; postKey: string; view: CollectionView }
  | { status: 'error'; problem: Problem };
export interface PostDraftActionInput {
  postKey: string;
  expectedRevision: number;
}
export type DeletePostDraftResult = MediaDeleteResult;
export type CaptionLanguage = 'en' | 'ko' | 'ja';
export interface GenerateCaptionInput {
  postKey: string;
  mediaIds: string[];
  language: CaptionLanguage;
  /** The account the post is written for. Its persona, if any, writes the captions. */
  accountId?: string;
}
export type GenerateCaptionResult =
  | {
      status: 'generated';
      captions: [string, string, string];
      /** Korean renderings, present when a persona wrote the captions in another language. */
      translations?: [string, string, string];
    }
  | { status: 'cancelled' }
  | { status: 'error'; problem: Problem };
export interface GenerateContentInput {
  postKey: string;
  language: CaptionLanguage;
}
export interface AIContentDraft {
  id: string;
  createdAt: string;
  language: CaptionLanguage;
  sourceImageCount: number;
  analysis: string;
  concept: string;
  product: string;
  caption: string;
  imagePrompts: string[];
  images: string[];
  directory: string;
}
export type GenerateContentResult =
  | { status: 'generated'; draft: AIContentDraft }
  | { status: 'empty' }
  | { status: 'cancelled' }
  | { status: 'error'; problem: Problem };
export interface PostComment {
  caption: string;
  link: string;
  updatedAt: string;
}
export interface SavePostCommentInput {
  postKey: string;
  caption: string;
  link: string;
  /** What the comment says in Korean, when it is an AI suggestion kept as generated. */
  translation?: string | null;
}
export interface GeneratePostCommentInput {
  postKey: string;
  /** The account the post is written for; null when none could be determined. */
  accountId: string | null;
}
export type GeneratePostCommentResult =
  | {
      status: 'generated';
      comments: [string, string, string];
      translations?: [string, string, string];
    }
  | { status: 'cancelled' }
  | { status: 'error'; problem: Problem };
export type PostCommentResult =
  | { status: 'saved'; comment: PostComment; view: CollectionView; notice?: string }
  | { status: 'error'; problem: Problem };
export interface OpenPostLinkInput {
  postKey: string;
  kind: 'original' | 'comment';
}
export type PostLinkResult = { status: 'opened' } | { status: 'error'; problem: Problem };
export interface Snapshot {
  root: string;
  libraryId?: string | null;
  loadedAt: string;
  sourceCount: number;
  posts: Post[];
  warnings: Problem[];
  stateStatus: 'absent' | 'read_only' | 'unavailable';
}
export interface CollectionView {
  snapshot: Snapshot | null;
  error: Problem | null;
}
export interface AppCapabilities {
  aiContent: boolean;
}
export interface ChatGptState {
  status: 'signed_out' | 'signed_in' | 'signing_in' | 'unavailable';
  problem?: Problem;
}
export type ChatGptResult =
  | { status: 'ok' | 'cancelled'; state: ChatGptState }
  | { status: 'error'; state: ChatGptState; problem: Problem };

export interface ThreadsMediaApi
  extends
    ThreadsApiMethods,
    ManagedThreadsMethods,
    MobilePublicationMethods,
    DailyMethods,
    MentMethods,
    PersonaImageMethods {
  getMobilePublicationStatuses(): Promise<MobilePublicationStatusesResult>;
  getAuthState(): Promise<AppAuthState>;
  signIn(accountId: string, password: string): Promise<AppAuthState>;
  signOut(): Promise<AppAuthState>;
  changePassword(currentPassword: string, newPassword: string): Promise<AppAuthState>;
  onAuthStateChanged(listener: (state: AppAuthState) => void): () => void;
  reportUpdateBlocked(blocked: boolean): Promise<void>;
  chatGptState(): Promise<ChatGptState>;
  loginChatGpt(): Promise<ChatGptResult>;
  cancelChatGptLogin(): Promise<ChatGptResult>;
  logoutChatGpt(): Promise<ChatGptResult>;
  capabilities(): Promise<AppCapabilities>;
  /** Update notes this PC has not seen yet (2026-11-26); empty when there are none. */
  getReleaseNotes(): Promise<ReleaseNote[]>;
  /** Records the running version's notes as seen. */
  markReleaseNotesSeen(): Promise<void>;
  current(): Promise<CollectionView>;
  chooseFolder(): Promise<CollectionView>;
  refresh(): Promise<CollectionView>;
  downloadStatus(): Promise<DownloadView>;
  prepareDownload(account: string): Promise<DownloadView>;
  startDownload(): Promise<DownloadView>;
  resumeDownloads(): Promise<DownloadView>;
  recoverDownloads(): Promise<DownloadView>;
  libraryRoot(): Promise<string | null>;
  backupDatabase(): Promise<LibraryMaintenanceResult>;
  restoreDatabase(): Promise<LibraryMaintenanceResult>;
  reconnectLibrary(): Promise<LibraryMaintenanceResult>;
  exportPost(postKey: string): Promise<PostExportResult>;
  saveMediaEdit(input: MediaEditInput): Promise<MediaEditResult>;
  deleteMedia(input: MediaDeleteInput): Promise<MediaDeleteResult>;
  recoverDeletions(): Promise<MediaDeleteResult>;
  savePostComment(input: SavePostCommentInput): Promise<PostCommentResult>;
  openPostLink(input: OpenPostLinkInput): Promise<PostLinkResult>;
  savePostDraft(input: SavePostDraftInput): Promise<PostDraftResult>;
  getDraftNote(input: { postKey: string }): Promise<DraftNoteResult>;
  /** Three short follow-up comments for the saved post; cancelled like a caption generation. */
  generatePostComment(input: GeneratePostCommentInput): Promise<GeneratePostCommentResult>;
  pickLocalPostMedia(): Promise<PickLocalPostMediaResult>;
  addLocalPostMedia(
    files: File[],
    current?: LocalPostMediaCurrent,
  ): Promise<PickLocalPostMediaResult>;
  createLocalPost(input: CreateLocalPostInput): Promise<CreateLocalPostResult>;
  discardLocalPostMedia(selectionId: string): Promise<void>;
  deletePostDraft(input: PostDraftActionInput): Promise<DeletePostDraftResult>;
  exportPostDraft(input: PostDraftActionInput): Promise<PostExportResult>;
  generateCaption(input: GenerateCaptionInput): Promise<GenerateCaptionResult>;
  cancelCaption(): Promise<void>;
  generateContent(input: GenerateContentInput): Promise<GenerateContentResult>;
  loadContent(input: { postKey: string }): Promise<GenerateContentResult>;
  revealContent(input: { postKey: string }): Promise<PostLinkResult>;
  copyContentCaption(input: { postKey: string }): Promise<PostLinkResult>;
  cancelContent(): Promise<void>;
}

export type MediaDeleteInput =
  { kind: 'edit'; postKey: string; mediaId: string } | { kind: 'post'; postKey: string };

export type MediaDeleteResult =
  | { status: 'deleted'; view: CollectionView }
  | { status: 'cancelled' }
  | { status: 'error'; problem: Problem };

export type MediaEditInput =
  | {
      postKey: string;
      mediaId: string;
      kind: 'crop';
      crop: { x: number; y: number; width: number; height: number };
    }
  | { postKey: string; mediaId: string; kind: 'capture'; png: Uint8Array; time: number }
  | { postKey: string; mediaId: string; kind: 'trim'; start: number; end: number; mute?: boolean };

export type MediaEditResult =
  | { status: 'saved'; mediaId: string; view: CollectionView }
  | { status: 'error'; problem: Problem };

export type PostExportResult =
  | { status: 'saved'; fileName: string }
  | { status: 'cancelled' }
  | { status: 'error'; problem: Problem };

export interface DownloadTarget {
  account: string;
  postId: string;
  ordinal: number;
  kind: 'image' | 'video';
}
export type DownloadPhase =
  | 'idle'
  | 'checking'
  | 'ready'
  | 'downloading'
  | 'validating'
  | 'deduplicating'
  | 'waiting'
  | 'stopping'
  | 'recovering'
  | 'complete'
  | 'blocked'
  | 'error';
export interface DownloadBatch {
  totalPosts: number;
  completedPosts: number;
  totalFiles: number;
  completedFiles: number;
  totalRounds: number;
  currentRound: number;
  deferredPosts: number;
  skippedPosts?: number;
}
export interface DownloadView {
  phase: DownloadPhase;
  target: DownloadTarget | null;
  nextAllowedAt: number | null;
  problem: Problem | null;
  recoverable: boolean;
  resumable?: boolean;
  received: number;
  total: number | null;
  revision: number;
  batch?: DownloadBatch | null;
  cleanedPosts?: number;
  releasedPosts?: number;
  downloadedPosts?: number;
  duplicatePostsRemoved?: number;
}

export type LibraryMaintenanceOperation = 'backup' | 'restore' | 'reconnect';
export type LibraryMaintenanceResult =
  | {
      status: 'complete';
      operation: LibraryMaintenanceOperation;
      view: CollectionView;
      filePath?: string;
      automaticBackupPath?: string;
      restoreMode?: 'metadata' | 'full';
      historyReviewRequired?: boolean;
    }
  | { status: 'cancelled' }
  | { status: 'error'; problem: Problem };
