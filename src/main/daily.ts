import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { CaptionLanguage } from '../shared/contracts';
import {
  DAILY_CAPTION_IMAGES,
  DAILY_DESCRIPTION_LIMIT,
  DAILY_KOREAN_DRAFT_LIMIT,
  DAILY_MEDIA_LIMIT,
  DAILY_NAME_LIMIT,
  DAILY_POST_KINDS,
  DAILY_TEXT_LIMIT,
  type DailyAnswer,
  type DailyAnswerState,
  type DailyAutoRun,
  type DailyCaptionResult,
  type DailyDraft,
  type DailyLinkResult,
  type DailyMediaResult,
  type DailyPersona,
  type DailyPost,
  type DailyPostKind,
  type DailyRepliesResult,
  type DailyReply,
  type DailyReplyThread,
  type DailyResult,
  type DailyUpload,
  type DailyView,
  type DailyWaitingNote,
  dailyMode,
  dailyTextLength,
  dailyTopicProblem,
  dailyTopicValue,
} from '../shared/daily';
import type { MobilePublication } from '../shared/mobile-publications';
import type { ImageItems, ImageItemsResult, ImageShot } from '../shared/persona-images';
import { ViewError } from './collection';
import type { DailyMediaLibrary, StoredDailyMedia } from './daily-media';
import {
  DAILY_LIBRARY_ID,
  threadsId,
  validDailyBody,
  validDailyText,
  validDailyTranslation,
  type DailyPartition,
  type DailyScope,
  type StoredDailyAnswer,
  type StoredDailyPost,
} from './daily-store';
import type { ImageStudio } from './image-studio';
import { exactKeys, isObject, parseManagedAccount, validId } from './managed-threads-store';
import type { MediaRegistry } from './media';
import {
  parsePublicationResponse,
  parsePublications,
  timestamp,
  uuid,
  type PublicationRequest,
} from './mobile-publication-data';
import { validUrl } from './open-post-link';
import {
  parseUploadUrls,
  preparedFileDigest,
  uploadPublicationFile,
} from './publication-s3-upload';
import { ServiceApiError, type ServiceApiClient, type ServiceBusinessContext } from './service-api';
import type { ThreadsUploadFile } from './threads-media';

type Client = Pick<
  ServiceApiClient,
  | 'getBusinessContext'
  | 'assertBusinessContext'
  | 'businessSignal'
  | 'publicationRequest'
  | 'managedThreadsRequest'
  | 'personaRequest'
  | 'replyRequest'
>;
interface Store {
  read(scope: DailyScope): Promise<DailyPartition>;
  /** Null while there is no file at all; only the attachment cleanup needs it. */
  readExisting?(scope: DailyScope): Promise<DailyPartition | null>;
  update<T>(scope: DailyScope, change: (partition: DailyPartition) => T): Promise<T>;
}
/** What the controller uses of the attachment library (2026-11-24). */
type MediaLibrary = Pick<
  DailyMediaLibrary,
  | 'ready'
  | 'pick'
  | 'add'
  | 'discard'
  | 'staged'
  | 'commit'
  | 'track'
  | 'url'
  | 'uploadSource'
  | 'remove'
  | 'sweep'
  | 'reset'
>;
interface Options {
  client: Client;
  store: Store;
  service: string;
  /** Writes three posts for the persona. Throws a ViewError the user can read. */
  generate(persona: DailyPersona, recentPosts: string[], today: string): Promise<DailyDraft[]>;
  /** Says in Korean what one post of the persona says. Throws a ViewError the user can read. */
  translate(persona: DailyPersona, text: string): Promise<string>;
  /** Writes a Korean draft as a post in the persona's language. Throws a readable ViewError. */
  compose(persona: DailyPersona, korean: string): Promise<string>;
  /**
   * Writes a Korean answer draft as the persona's answer in its language. It is never handed the
   * reply being answered. Throws a readable ViewError.
   */
  composeAnswer(persona: DailyPersona, korean: string): Promise<string>;
  /** Says in Korean what replies to one post say, by reply id. Throws a readable ViewError. */
  translateReplies(
    persona: DailyPersona,
    post: string,
    replies: { id: string; text: string }[],
  ): Promise<{ id: string; korean: string }[]>;
  /** Writes the text of a post from its photos, with its Korean. Throws a readable ViewError. */
  writeCaption?(
    persona: DailyPersona,
    recentPosts: string[],
    photos: string[],
  ): Promise<DailyDraft>;
  /** Writes every item of a post's image for the persona. Throws a readable ViewError. */
  writeItems?(
    persona: DailyPersona,
    known: { today: string; avoid: string[]; looks?: string },
    shot: ImageShot,
  ): Promise<ImageItems>;
  /** The images of personas not sent yet (2026-12-07); left out where none are made. */
  images?: Pick<ImageStudio, 'busy' | 'remove' | 'about' | 'chosen' | 'attach' | 'trashSent'>;
  /** Opens an https address in the user's browser. */
  openExternal(url: string): Promise<void>;
  now?: () => Date;
  /** The attachments of daily posts (2026-11-24); left out where none are used. */
  media?: MediaLibrary;
  /** Fixes the bytes of attachments for upload with the checks of 모바일로 보내기. */
  prepareUpload?(
    source: { registry: MediaRegistry; root: string },
    ids: string[],
    directory: string,
  ): Promise<ThreadsUploadFile[]>;
  /** A fresh folder for one request's prepared files; it is removed after the upload. */
  workDirectory?(requestId: string): Promise<string>;
  /** PUTs one prepared file to its signed address. */
  upload?: typeof uploadPublicationFile;
  /** Upload progress of the post being sent, for the screen; null when the upload ends. */
  onUpload?(upload: DailyUpload | null): void;
}
/** What the server last said about one send. Memory only; rebuilt by `state()`. */
interface Remote {
  requestId: string;
  note: DailyWaitingNote | null;
  started: boolean;
}

const RECENT_POSTS = 30;
/** What the persona wrote lately, newest first. A post of only images or videos has no text to
 * steer away from (2026-11-24). */
const recentTexts = (partition: DailyPartition, personaId: string, except?: string) =>
  partition.posts
    .filter((post) => post.personaId === personaId && post.id !== except && post.text.trim())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, RECENT_POSTS)
    .map((post) => post.text);
const LANGUAGES: CaptionLanguage[] = ['ko', 'ja', 'en'];
const EMPTY: DailyView = {
  personas: [],
  posts: [],
  generatingPersonaId: null,
  translatingPostId: null,
  translatingRepliesPostId: null,
  unsyncedPersonas: 0,
  mediaReady: false,
};
/** An attachment id of a post dialog: 32 lowercase hex characters. */
const mediaId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const postKindInput = (v: unknown): v is DailyPostKind =>
  DAILY_POST_KINDS.includes(v as DailyPostKind);
/** The attachment ids a post dialog sends, in posting order; undefined keeps the post's own. */
const mediaInput = (v: unknown): v is string[] | undefined =>
  v === undefined ||
  (Array.isArray(v) &&
    v.length <= DAILY_MEDIA_LIMIT &&
    v.every(mediaId) &&
    new Set(v).size === v.length);
/** The server's attachment list is exactly the one sent. */
const sameMedia = (a: PublicationRequest['media'], b: PublicationRequest['media']) =>
  a.length === b.length &&
  a.every(
    (m, i) =>
      m.id === b[i].id &&
      m.ordinal === b[i].ordinal &&
      m.kind === b[i].kind &&
      m.contentType === b[i].contentType &&
      m.size === b[i].size &&
      m.sha256 === b[i].sha256,
  );
/** The server keeps no attachments: its file upload is not set up. */
const storageOff = (error: unknown) =>
  error instanceof ServiceApiError &&
  (error.code === 'STORAGE_NOT_CONFIGURED' || error.code === 'S3_NOT_CONFIGURED');
const STORAGE_OFF = '서버의 파일 업로드 설정이 꺼져 있습니다. 관리자에게 확인해 주세요.';
/** The server checks each file (HEAD, copy, HEAD) in turn, up to 30 seconds each. */
const completeTimeout = (files: number) => 15_000 + 30_000 * files;
/** How much reply text one [한국어 뜻 보기] hands to ChatGPT (2026-11-21): the result fits 64KiB and 180s. */
const REPLY_BATCH = 4000;
/** The server's summary of one post's replies. Memory only; rebuilt when the board is read. */
interface ReplySummary {
  publicationId: string;
  /** null for a post with only an auto-reply run (2026-12-01): no replies stored yet. */
  fetchedAt: string | null;
  count: number;
  answers: { queued: number; failed: number; unknown: number };
  autoRun: DailyAutoRun | null;
}
type AnswerStatus = 'queued' | 'failed' | 'unknown' | 'published' | 'cancelled';
const ANSWER_STATUSES: AnswerStatus[] = ['queued', 'failed', 'unknown', 'published', 'cancelled'];
/** Not yet ended: the phone still has it. */
const unfinished = (status: AnswerStatus) =>
  status === 'queued' || status === 'failed' || status === 'unknown';
/** One answer as the server sends it to this PC; fields this PC does not use are left out. */
interface ServerAnswer {
  id: string;
  replyThreadsId: string;
  text: string;
  status: AnswerStatus;
  /** The Threads number of a posted answer; null until a fetch or a phone report gives it. */
  threadsId: string | null;
  errorCode: number | null;
  createdAt: string;
  publishedAt: string | null;
  /** Written by AI on the phone (2026-12-01); a server before auto replies sends no origin. */
  auto: boolean;
}
function serverAnswer(value: unknown): ServerAnswer | null {
  if (
    !isObject(value) ||
    !uuid(value.id) ||
    !threadsId(value.replyThreadsId) ||
    !validDailyText(value.text) ||
    !ANSWER_STATUSES.includes(value.status as AnswerStatus) ||
    !(value.threadsId === null || threadsId(value.threadsId)) ||
    !(value.errorCode === null || Number.isSafeInteger(value.errorCode)) ||
    !timestamp(value.createdAt) ||
    !(value.publishedAt === null || timestamp(value.publishedAt))
  )
    return null;
  return {
    id: value.id,
    replyThreadsId: value.replyThreadsId,
    text: value.text,
    status: value.status as AnswerStatus,
    threadsId: value.threadsId as string | null,
    errorCode: value.errorCode as number | null,
    createdAt: value.createdAt,
    publishedAt: value.publishedAt as string | null,
    auto: value.origin === 'auto',
  };
}
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const AUTO_RUN_KINDS: DailyAutoRun['kind'][] = ['answer', 'fetch'];
const AUTO_RUN_STATUSES: DailyAutoRun['status'][] = ['reserved', 'answered', 'failed', 'done'];
/**
 * The latest auto-reply run of a post (2026-12-01). Only shown, so one this PC cannot read is left
 * out rather than failing the whole summary; a server before auto replies sends none.
 */
function autoRun(value: unknown): DailyAutoRun | null {
  if (
    !isObject(value) ||
    typeof value.runDate !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.runDate) ||
    !AUTO_RUN_KINDS.includes(value.kind as DailyAutoRun['kind']) ||
    !AUTO_RUN_STATUSES.includes(value.status as DailyAutoRun['status']) ||
    !(value.replyCount === null || count(value.replyCount)) ||
    !(value.target === null || count(value.target)) ||
    !count(value.answers) ||
    !count(value.posted) ||
    !(
      value.reason === null ||
      (typeof value.reason === 'string' && /^[A-Z_]{1,80}$/.test(value.reason))
    ) ||
    !(value.errorCode === null || Number.isSafeInteger(value.errorCode))
  )
    return null;
  return {
    runDate: value.runDate,
    kind: value.kind as DailyAutoRun['kind'],
    status: value.status as DailyAutoRun['status'],
    replyCount: value.replyCount as number | null,
    target: value.target as number | null,
    answers: value.answers as number,
    posted: value.posted as number,
    reason: value.reason as string | null,
    errorCode: value.errorCode as number | null,
  };
}
/** One reply as the server sends it to this PC. */
interface ServerReply {
  threadsId: string;
  parentThreadsId: string;
  username: string;
  text: string;
  permalink: string | null;
  mediaType: string;
  ownedByMe: boolean;
  postedAt: string;
}
/** One post's replies and answers as last read from the server. */
interface ThreadRead {
  publicationId: string;
  fetchedAt: string | null;
  rootThreadsId: string | null;
  replies: ServerReply[];
  answers: ServerAnswer[];
}
/**
 * The server refused an answer and holds none of that id, so it may become a draft again. A lost
 * answer or a sign-in to renew leaves it as sent: the same id may be repeated.
 */
const refusedAnswer = (error: unknown) =>
  error instanceof ServiceApiError &&
  (error.code === 'MIGRATION_REQUIRED' ||
    (error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 403));
/**
 * The server cannot show replies: an older build without the routes, or one whose tables are not
 * created. The board then simply shows no replies, as before.
 */
const noReplyStore = (error: unknown) =>
  error instanceof ServiceApiError &&
  (error.code === 'MIGRATION_REQUIRED' ||
    (error.code === 'REPLY_REQUEST_FAILED' && error.status === 404));
/** Only a Threads page is opened from a reply (2026-11-21), never another site it may name. */
const THREADS_HOSTS = ['threads.com', 'www.threads.com', 'threads.net', 'www.threads.net'];
const threadsLink = (url: string) =>
  validUrl(url) &&
  new URL(url).protocol === 'https:' &&
  THREADS_HOSTS.includes(new URL(url).hostname);
function replySummaries(value: unknown): Map<string, ReplySummary> | null {
  if (!isObject(value) || !Array.isArray(value.posts)) return null;
  const summaries = new Map<string, ReplySummary>();
  for (const row of value.posts) {
    if (!isObject(row)) return null;
    // A daily post this PC did not write (its keys are UUIDs) has no card here; the rest stand.
    if (!uuid(row.postKey)) continue;
    // A post with only a run has no fetch yet (2026-12-01).
    if (
      !uuid(row.publicationId) ||
      !(row.fetchedAt === null || timestamp(row.fetchedAt)) ||
      !count(row.count) ||
      !isObject(row.answers) ||
      !count(row.answers.queued) ||
      !count(row.answers.failed) ||
      !count(row.answers.unknown)
    )
      return null;
    summaries.set(row.postKey, {
      publicationId: row.publicationId,
      fetchedAt: row.fetchedAt as string | null,
      count: row.count as number,
      answers: {
        queued: row.answers.queued as number,
        failed: row.answers.failed as number,
        unknown: row.answers.unknown as number,
      },
      autoRun: autoRun(row.autoRun),
    });
  }
  return summaries;
}
function serverReply(value: unknown): ServerReply | null {
  if (
    !isObject(value) ||
    !threadsId(value.threadsId) ||
    !threadsId(value.parentThreadsId) ||
    typeof value.username !== 'string' ||
    !value.username ||
    value.username.length > 100 ||
    typeof value.text !== 'string' ||
    dailyTextLength(value.text) > DAILY_TEXT_LIMIT ||
    !(
      value.permalink === null ||
      (typeof value.permalink === 'string' &&
        value.permalink.startsWith('https://') &&
        value.permalink.length <= 500)
    ) ||
    typeof value.mediaType !== 'string' ||
    !value.mediaType ||
    value.mediaType.length > 40 ||
    typeof value.ownedByMe !== 'boolean' ||
    !timestamp(value.postedAt)
  )
    return null;
  return {
    threadsId: value.threadsId,
    parentThreadsId: value.parentThreadsId,
    username: value.username,
    text: value.text,
    permalink: value.permalink,
    mediaType: value.mediaType,
    ownedByMe: value.ownedByMe,
    postedAt: value.postedAt,
  };
}
/**
 * The replies the next [한국어 뜻 보기] writes in Korean: other people's replies with text and no
 * rendering, in the server's order (newest first), until the text would pass `limit` characters.
 */
export function dailyReplyBatch(replies: DailyReply[], limit = REPLY_BATCH): DailyReply[] {
  const batch: DailyReply[] = [];
  let length = 0;
  for (const reply of replies) {
    if (reply.ownedByMe || !reply.text.trim() || reply.translation !== null) continue;
    length += dailyTextLength(reply.text);
    if (length > limit) break;
    batch.push(reply);
  }
  return batch;
}
/**
 * The server has nowhere to keep personas: an older build without the routes, or one whose table
 * is not created. A persona the server never held (`synced` is not true) may then be changed on
 * this PC alone, because nothing there can differ and the next sync uploads it; the PC must work
 * whichever of the two is updated first. A persona the server did hold is never changed here
 * alone: its server copy would win at the next sync and undo the change.
 */
const noPersonaStore = (error: unknown) =>
  error instanceof ServiceApiError &&
  (error.code === 'MIGRATION_REQUIRED' ||
    (error.code === 'PERSONA_REQUEST_FAILED' && error.status === 404));
/** What the server keeps of a persona. Posts and their Korean renderings stay on this PC. */
const PERSONA_FIELDS = ['name', 'accountId', 'language', 'description', 'createdAt'] as const;
/** One persona as the server sends it, or null when it is not one. */
function remotePersona(value: unknown): DailyPersona | null {
  if (
    !isObject(value) ||
    !uuid(value.id) ||
    typeof value.name !== 'string' ||
    !value.name ||
    value.name.length > DAILY_NAME_LIMIT ||
    !validId(value.accountId) ||
    !LANGUAGES.includes(value.language as CaptionLanguage) ||
    typeof value.description !== 'string' ||
    value.description.length > DAILY_DESCRIPTION_LIMIT ||
    !timestamp(value.createdAt)
  )
    return null;
  return {
    id: value.id,
    name: value.name,
    accountId: value.accountId,
    language: value.language as CaptionLanguage,
    description: value.description,
    createdAt: value.createdAt,
  };
}

/** The PC's calendar date. The writer only needs the time of year, so the time zone is no matter. */
const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function fail(code: string, message: string): never {
  throw new ViewError(code, message);
}
const invalid = (): never => fail('daily_input', '입력한 내용을 확인해 주세요.');
const safeProblem = (error: unknown) =>
  error instanceof ViewError || error instanceof ServiceApiError
    ? { code: error.code, message: error.message }
    : { code: 'daily_failed', message: '일상 글 작업을 끝내지 못했습니다. 다시 시도해 주세요.' };

/** A send of this PC that must not stay postable once another send of the post is published. */
interface Leftover {
  requestId: string;
  row: { id: string; version: number } | null;
}
type Verdict =
  | {
      kind: 'published';
      sentAt: string | null;
      leftover: Leftover | null;
      /**
       * The kind of the send that was posted (2026-11-30): null for a send without one, undefined
       * when neither the server nor this PC's request tells.
       */
      sentKind?: DailyPostKind | null;
    }
  | { kind: 'draft' }
  | { kind: 'waiting'; sentAt: string | null; note: DailyWaitingNote | null; started: boolean }
  | { kind: 'unchanged' };

/** Reads the server's publications of one post. The server, not this PC, decides the state. */
export function dailyVerdict(post: StoredDailyPost, rows: MobilePublication[]): Verdict {
  // A cancelled send that the phone posted anyway still ends as a published root.
  const published = rows.find((row) => row.rootStatus === 'published');
  const row = post.send
    ? rows.find((item) => item.requestId === post.send!.request.requestId)
    : undefined;
  if (published) {
    // The post was sent again after a cancel, and the cancelled send was the one posted.
    const leftover =
      post.send && row?.id !== published.id && (!row || row.rootStatus === 'queued')
        ? {
            requestId: post.send.request.requestId,
            row: row ? { id: row.id, version: row.version } : null,
          }
        : null;
    // A server that keeps kinds tells; an older one only through this PC's own request.
    const sentKind =
      published.postKind !== undefined
        ? published.postKind
        : post.send && row?.id === published.id
          ? (post.send.request.postKind ?? null)
          : undefined;
    return { kind: 'published', sentAt: published.sentAt, leftover, sentKind };
  }
  if (!post.send) return { kind: 'unchanged' };
  if (!row || row.status === 'uploading')
    return { kind: 'waiting', sentAt: null, note: 'unconfirmed', started: false };
  if (row.status === 'cancelled') return { kind: 'draft' };
  if (row.status === 'started')
    return {
      kind: 'waiting',
      sentAt: row.sentAt,
      note: row.rootStatus === 'failed' ? 'failed' : 'check_phone',
      started: true,
    };
  return {
    kind: 'waiting',
    sentAt: row.sentAt,
    note: row.status === 'expired' ? 'expired' : null,
    started: false,
  };
}

export class DailyController {
  private mutating = false;
  private generatingPersonaId: string | null = null;
  private translatingPostId: string | null = null;
  private translatingRepliesPostId: string | null = null;
  private composing = false;
  /** A draft is being made from images, from copying them to dropping them from the list. */
  private drafting = false;
  /** The items of an image form are being written (2026-12-07). */
  private describing = false;
  private readonly remote = new Map<string, Remote>();
  /** By post id; empty while the server cannot show replies. */
  private replySummary = new Map<string, ReplySummary>();
  /**
   * The replies and answers last read, by post (2026-11-21): the replies an answer may go to and
   * the only Threads addresses a link may open. A late read of one post never replaces another's.
   * `scope` is the service and user they were read for; after a change of either they are not
   * used. Memory only.
   */
  private readonly reads = new Map<string, { scope: string; read: ThreadRead }>();
  /**
   * By post, the fetch its window had shown before it was opened this time (null: never opened).
   * Replies written after it are marked new for as long as that window stays open (2026-11-23).
   */
  private readonly seenBefore = new Map<string, string | null>();
  /** A sync with the server that is under way; changes wait for it. */
  private syncing: Promise<void> | null = null;
  /** Mode writes under way (2026-11-27); they wait for no other work, but the app waits for them. */
  private modeWrites = 0;
  /** Server personas the last sync left out because another persona here uses their account. */
  private conflicts = 0;
  /** The attachments whose file was there when the view was last built (2026-11-24). */
  private present = new Set<string>();
  /** Scopes whose unsaved attachment folders were cleaned in this run of the app. */
  private readonly swept = new Set<string>();
  constructor(private readonly options: Options) {}
  /** A send, cancel, save or sync is talking to the server or the file, or a mode is written. */
  get busy(): boolean {
    return this.mutating || this.drafting || this.syncing !== null || this.modeWrites > 0;
  }
  /** ChatGPT is writing: posts, a Korean rendering, or a post from a Korean draft. */
  get generating(): boolean {
    return (
      this.generatingPersonaId !== null ||
      this.translatingPostId !== null ||
      this.translatingRepliesPostId !== null ||
      this.composing ||
      this.describing
    );
  }
  get active(): boolean {
    return this.mutating || this.drafting || this.generating;
  }
  private now(): string {
    return (this.options.now?.() ?? new Date()).toISOString();
  }
  private scope(context: ServiceBusinessContext): DailyScope {
    return { service: this.options.service, ownerId: context.ownerId };
  }
  private assert(context: ServiceBusinessContext) {
    this.options.client.assertBusinessContext(context);
  }
  private async request(
    context: ServiceBusinessContext,
    operation: Parameters<Client['publicationRequest']>[1],
    id?: string,
    body?: unknown,
    timeoutMs?: number,
  ) {
    this.assert(context);
    const response =
      timeoutMs === undefined
        ? await this.options.client.publicationRequest(context, operation, id, body)
        : await this.options.client.publicationRequest(context, operation, id, body, {
            timeoutMs,
          });
    this.assert(context);
    return response;
  }
  /**
   * Every send of the post, cancelled ones included. Attachments are only checked for form here
   * (2026-11-24): an earlier send may have had others, so only the current request is compared.
   */
  private async list(
    context: ServiceBusinessContext,
    postId: string,
    expected?: PublicationRequest,
  ) {
    const rows = parsePublications(
      await this.request(context, 'list', undefined, {
        libraryId: DAILY_LIBRARY_ID,
        postKey: postId,
      }),
      0,
    );
    if (
      rows.some(
        (row) =>
          row.source.libraryId !== DAILY_LIBRARY_ID || row.source.postKey !== postId || row.comment,
      )
    )
      fail('INVALID_RESPONSE', '다른 글의 응답을 받았습니다.');
    const mine = expected && rows.find((row) => row.requestId === expected.requestId);
    if (mine && (mine.caption !== expected!.caption || !sameMedia(mine.media, expected!.media)))
      fail('INVALID_RESPONSE', '전송 요청과 서버에 저장된 글이 다릅니다.');
    return rows;
  }
  private async accounts(context: ServiceBusinessContext) {
    const raw = await this.options.client.managedThreadsRequest(context, 'list');
    this.assert(context);
    if (!isObject(raw) || !Array.isArray(raw.accounts))
      return fail('INVALID_RESPONSE', '계정 목록을 확인하지 못했습니다.');
    try {
      return raw.accounts.map((account) => parseManagedAccount(account, context.ownerId));
    } catch {
      return fail('INVALID_RESPONSE', '계정 목록을 확인하지 못했습니다.');
    }
  }
  private async personas(
    context: ServiceBusinessContext,
    operation: Parameters<Client['personaRequest']>[1],
    id?: string,
    body?: unknown,
  ) {
    this.assert(context);
    const response = await this.options.client.personaRequest(context, operation, id, body);
    this.assert(context);
    return response;
  }
  /**
   * Brings this PC's personas and the server's together (2026-11-18). The file stays complete, so
   * everything else keeps reading it; the server copy is what the phone and another PC see.
   * - only on the server: taken into the file (a new PC);
   * - only here: created on the server, which never overwrites an id it already has (the first
   *   move of older data, a restored file, a server database that was reset);
   * - on both: the server's fields win, and fields this version does not know are kept.
   * A server that cannot be read leaves the file as it is. Only a changed sign-in throws.
   */
  private async sync(context: ServiceBusinessContext): Promise<void> {
    const scope = this.scope(context);
    this.conflicts = 0;
    /** A failed call leaves things as they are, but a sign-in the server refuses must surface. */
    const tolerate = (error: unknown) => {
      this.assert(context);
      if (error instanceof ServiceApiError && error.code === 'AUTH_REQUIRED') throw error;
    };
    let remote: DailyPersona[];
    try {
      const raw = await this.personas(context, 'list');
      const rows = isObject(raw) && Array.isArray(raw.personas) ? raw.personas : null;
      const parsed = rows?.map(remotePersona);
      if (!parsed || parsed.some((persona) => !persona)) return;
      remote = parsed as DailyPersona[];
    } catch (error) {
      return tolerate(error);
    }
    const onServer = new Set(remote.map((persona) => persona.id));
    const before = await this.options.store.read(scope);
    for (const persona of before.personas.filter((p) => !onServer.has(p.id)))
      try {
        const { id, name, accountId, language, description, createdAt } = persona;
        await this.personas(context, 'create', undefined, {
          id,
          name,
          accountId,
          language,
          description,
          createdAt,
        });
        onServer.add(id);
      } catch (error) {
        // It stays on this PC and is counted as unsynced; the next sync tries again.
        tolerate(error);
      }
    /** Applies the server's personas; says how many it left out and whether anything changed. */
    const take = (partition: DailyPartition) => {
      let conflicts = 0;
      let changed = false;
      for (const theirs of remote) {
        if (
          partition.personas.some((p) => p.accountId === theirs.accountId && p.id !== theirs.id)
        ) {
          conflicts += 1;
          continue;
        }
        const mine = partition.personas.find((p) => p.id === theirs.id);
        if (!mine) partition.personas.push({ ...theirs });
        else if (PERSONA_FIELDS.every((field) => mine[field] === theirs[field])) continue;
        else for (const field of PERSONA_FIELDS) Object.assign(mine, { [field]: theirs[field] });
        changed = true;
      }
      for (const mine of partition.personas) {
        const synced = onServer.has(mine.id);
        if ((mine.synced === true) === synced) continue;
        mine.synced = synced;
        changed = true;
      }
      return { conflicts, changed };
    };
    const first = take(structuredClone(before));
    let conflicts = first.conflicts;
    // The file is written only when something really differs: this runs at every look.
    if (first.changed)
      await this.options.store.update(scope, (partition) => {
        ({ conflicts } = take(partition));
        return partition;
      });
    this.conflicts = conflicts;
  }
  private view(partition: DailyPartition): DailyView {
    const media = this.options.media;
    return {
      mediaReady: media?.ready() ?? false,
      unsyncedPersonas:
        partition.personas.filter((persona) => persona.synced !== true).length + this.conflicts,
      personas: partition.personas.map((persona) => ({
        id: persona.id,
        name: persona.name,
        accountId: persona.accountId,
        language: persona.language,
        description: persona.description,
        createdAt: persona.createdAt,
        // Text is the mode without the field, as in the file (2026-11-27).
        ...(dailyMode(persona) === 'image' ? { mode: 'image' as const } : {}),
        ...(persona.synced === true ? {} : { synced: false }),
      })),
      posts: partition.posts.map((post): DailyPost => {
        const base = {
          id: post.id,
          personaId: post.personaId,
          text: post.text,
          translation: post.translation ?? null,
          topic: post.topic ?? null,
          // A published post keeps the kind it went out with; none for one sent before kinds.
          postKind: post.published ? (post.postKind ?? null) : (post.postKind ?? 'daily'),
          media: (post.media ?? []).map((file) => ({
            id: file.id,
            kind: file.kind,
            name: file.name,
            url: media && this.present.has(file.id) ? media.url(file.id) : null,
          })),
          createdAt: post.createdAt,
          replies: null,
          autoRun: null,
        };
        if (post.published) {
          const replies = this.replySummary.get(post.id);
          // New on the card: what came since the window last showed this post's replies.
          const seen = partition.replySeen?.find((item) => item.postId === post.id);
          return {
            ...base,
            state: 'published',
            note: null,
            started: false,
            sentAt: post.published.sentAt,
            replies: replies?.fetchedAt
              ? {
                  fetchedAt: replies.fetchedAt,
                  count: replies.count,
                  fresh: Math.max(0, replies.count - (seen?.count ?? 0)),
                  answers: replies.answers,
                }
              : null,
            autoRun: replies?.autoRun ?? null,
          };
        }
        if (!post.send)
          return { ...base, state: 'draft', note: null, started: false, sentAt: null };
        const remote = this.remote.get(post.id);
        const known = remote?.requestId === post.send.request.requestId ? remote : null;
        return {
          ...base,
          // What was sent; a request saved before kinds has none.
          postKind: post.send.request.postKind ?? null,
          state: 'waiting',
          note: known ? known.note : post.send.confirmed ? null : 'unconfirmed',
          started: known?.started ?? false,
          sentAt: post.send.sentAt,
        };
      }),
      generatingPersonaId: this.generatingPersonaId,
      translatingPostId: this.translatingPostId,
      translatingRepliesPostId: this.translatingRepliesPostId,
    };
  }
  /**
   * Reads which published posts have replies, once per look at the board (2026-11-21). A server
   * without replies leaves them out; any other failure keeps what was last read.
   */
  private async readReplySummary(context: ServiceBusinessContext) {
    try {
      this.assert(context);
      const summaries = replySummaries(await this.options.client.replyRequest(context, 'summary'));
      this.assert(context);
      if (summaries) this.replySummary = summaries;
    } catch (error) {
      this.assert(context);
      if (noReplyStore(error)) this.replySummary = new Map();
      else if (error instanceof ServiceApiError && error.code === 'AUTH_REQUIRED') throw error;
    }
  }
  /** The replies the server keeps for one published post. Nothing of them is stored here. */
  private async serverReplies(context: ServiceBusinessContext, postId: string) {
    const summary = this.replySummary.get(postId);
    if (!summary)
      return fail('daily_replies', '댓글을 찾을 수 없습니다. 일상 화면을 다시 확인하세요.');
    this.assert(context);
    const raw = await this.options.client.replyRequest(context, 'get', summary.publicationId);
    this.assert(context);
    const replies =
      isObject(raw) && Array.isArray(raw.replies) ? raw.replies.map(serverReply) : null;
    const answers =
      isObject(raw) && Array.isArray(raw.answers) ? raw.answers.map(serverAnswer) : null;
    if (
      !isObject(raw) ||
      !(raw.fetchedAt === null || timestamp(raw.fetchedAt)) ||
      !(raw.rootThreadsId === null || threadsId(raw.rootThreadsId)) ||
      !replies ||
      replies.some((reply) => !reply) ||
      !answers ||
      answers.some((answer) => !answer)
    )
      return fail('INVALID_RESPONSE', '댓글 목록을 확인하지 못했습니다.');
    const read: ThreadRead = {
      publicationId: summary.publicationId,
      fetchedAt: raw.fetchedAt as string | null,
      rootThreadsId: raw.rootThreadsId as string | null,
      replies: replies as ServerReply[],
      answers: answers as ServerAnswer[],
    };
    this.reads.set(postId, { scope: JSON.stringify(this.scope(context)), read });
    return read;
  }
  /** The replies with this PC's Korean renderings, each only for the text it was written for. */
  private static thread(
    postId: string,
    partition: DailyPartition,
    read: ThreadRead,
    seenBefore?: string | null,
  ): DailyReplyThread {
    // Both times are the server's ISO strings, so they compare as text.
    const fresh = (postedAt: string) =>
      seenBefore !== undefined && (seenBefore === null || postedAt > seenBefore)
        ? { fresh: true as const }
        : {};
    const notes = (partition.replyNotes ?? []).filter((note) => note.postId === postId);
    const mine = (partition.answers ?? [])
      .filter((answer) => answer.postId === postId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const server = (id: string) => read.answers.find((answer) => answer.id === id);
    const answers = mine.flatMap((answer): DailyAnswer[] => {
      // The server decides wherever it holds the id.
      const theirs = server(answer.id);
      const state: AnswerStatus | DailyAnswerState = theirs
        ? theirs.status
        : !answer.send
          ? 'draft'
          : answer.send.confirmed
            ? 'queued'
            : 'unconfirmed';
      // Settled by the next read: it is shown as a reply, or it is a draft again.
      if (state === 'published' || state === 'cancelled') return [];
      return [
        {
          id: answer.id,
          replyThreadsId: answer.replyThreadsId,
          text: theirs?.text ?? answer.text,
          translation: answer.translation ?? null,
          state,
          errorCode: theirs?.errorCode ?? null,
          postedBefore:
            state === 'draft' &&
            (answer.cancelledIds ?? []).some((id) => server(id)?.status === 'published'),
          ...(theirs?.auto ? { auto: true as const } : {}),
        },
      ];
    });
    // The server decides: an unfinished answer this PC does not hold is shown too.
    const held = new Set(mine.map((answer) => answer.id));
    for (const theirs of read.answers)
      if (!held.has(theirs.id) && unfinished(theirs.status))
        answers.push({
          id: theirs.id,
          replyThreadsId: theirs.replyThreadsId,
          text: theirs.text,
          translation: null,
          state: theirs.status as DailyAnswerState,
          errorCode: theirs.errorCode,
          postedBefore: false,
          ...(theirs.auto ? { auto: true as const } : {}),
        });
    // A posted answer shows as the persona's reply until a fetch stores it (2026-11-21); one with
    // no number yet is that stored reply when the same text stands under the same reply, written
    // after the answer was made: the server's match allows a minute of clock difference.
    const stored = read.replies;
    const storedAs = (answer: ServerAnswer, reply: Omit<ServerReply, 'permalink'>) =>
      answer.threadsId
        ? reply.threadsId === answer.threadsId
        : reply.ownedByMe &&
          reply.parentThreadsId === answer.replyThreadsId &&
          reply.text.trim() === answer.text.trim() &&
          Date.parse(reply.postedAt) >= Date.parse(answer.createdAt) - 60_000;
    const posted = read.answers.filter(
      (answer) => answer.status === 'published' && !stored.some((reply) => storedAs(answer, reply)),
    );
    // A stored reply keeps the AI mark of the answer it was posted as (2026-12-01).
    const auto = (reply: Omit<ServerReply, 'permalink'>) =>
      read.answers.some(
        (answer) => answer.auto && answer.status === 'published' && storedAs(answer, reply),
      )
        ? { auto: true as const }
        : {};
    return {
      postId,
      fetchedAt: read.fetchedAt,
      rootThreadsId: read.rootThreadsId,
      replies: [
        ...stored.map(({ permalink, ...reply }) => ({
          ...reply,
          translation:
            notes.find((note) => note.threadsId === reply.threadsId && note.text === reply.text)
              ?.translation ?? null,
          hasLink: permalink !== null,
          ...auto(reply),
          ...fresh(reply.postedAt),
        })),
        ...posted.map((answer) => ({
          threadsId: answer.threadsId ?? answer.id,
          parentThreadsId: answer.replyThreadsId,
          username: '',
          text: answer.text,
          translation: null,
          mediaType: 'TEXT_POST',
          hasLink: false,
          ownedByMe: true,
          postedAt: answer.publishedAt ?? answer.createdAt,
          fromAnswer: true as const,
          ...(answer.auto ? { auto: true as const } : {}),
          ...fresh(answer.publishedAt ?? answer.createdAt),
        })),
      ],
      answers,
    };
  }
  /** The replies last read for this post and the signed-in user, if any. */
  private read(context: ServiceBusinessContext, postId: string): ThreadRead | null {
    const last = this.reads.get(postId);
    return last && last.scope === JSON.stringify(this.scope(context)) ? last.read : null;
  }
  /**
   * Runs one action of the replies window and answers with the thread of the post as last read,
   * also after a failure, so a lost answer shows at once. `postId` is null for malformed input.
   */
  private async withThread(
    postId: string | null,
    action: (context: ServiceBusinessContext) => Promise<DailyPartition>,
    write = false,
  ): Promise<DailyRepliesResult> {
    let thread: DailyReplyThread | null = null;
    const seen = (context: ServiceBusinessContext, partition: DailyPartition) => {
      const read = postId ? this.read(context, postId) : null;
      thread =
        read && postId
          ? DailyController.thread(postId, partition, read, this.seenBefore.get(postId))
          : null;
    };
    const result = await (write ? this.mutate(action, seen) : this.respond(action, seen));
    return { ...result, thread };
  }
  /**
   * Brings this PC's answers of a post in line with what the server said (2026-11-21): one on
   * Threads is forgotten, one cancelled there is a draft again under a new id, and one the server
   * holds unfinished is sent with the server's text, also a draft or an unconfirmed send whose
   * first request arrived late. Says whether anything changed.
   */
  private static settle(partition: DailyPartition, postId: string, read: ThreadRead): boolean {
    let changed = false;
    const kept: StoredDailyAnswer[] = [];
    for (const answer of partition.answers ?? []) {
      const theirs =
        answer.postId === postId ? read.answers.find((item) => item.id === answer.id) : undefined;
      if (!theirs) kept.push(answer);
      else if (theirs.status === 'published') changed = true;
      else if (theirs.status === 'cancelled') {
        if (answer.send) {
          DailyController.reopen(answer);
          changed = true;
        }
        kept.push(answer);
      } else {
        if (!answer.send?.confirmed || answer.text !== theirs.text) changed = true;
        // The Korean it was written from described the text the user changed.
        if (answer.text !== theirs.text) answer.translation = null;
        answer.text = theirs.text;
        answer.send = { confirmed: true };
        kept.push(answer);
      }
    }
    if (changed) partition.answers = kept;
    return changed;
  }
  /** A cancelled id cannot be sent again, so the draft it becomes gets a new one. */
  private static reopen(answer: StoredDailyAnswer) {
    answer.cancelledIds = [...(answer.cancelledIds ?? []), answer.id];
    answer.id = randomUUID();
    answer.send = null;
  }
  /**
   * Reads one post's replies and answers, the only way they are read, and settles this PC's
   * answers with them. The card's answer counts follow the read; the summary is not read again.
   */
  private async readThread(context: ServiceBusinessContext, postId: string) {
    const read = await this.serverReplies(context, postId);
    const summary = this.replySummary.get(postId);
    if (summary?.publicationId === read.publicationId) {
      const count = (status: AnswerStatus) =>
        read.answers.filter((answer) => answer.status === status).length;
      summary.answers = {
        queued: count('queued'),
        failed: count('failed'),
        unknown: count('unknown'),
      };
    }
    const scope = this.scope(context);
    const before = await this.options.store.read(scope);
    if (!DailyController.settle(structuredClone(before), postId, read))
      return { partition: before, read };
    this.assert(context);
    const partition = await this.options.store.update(scope, (stored) => {
      DailyController.settle(stored, postId, read);
      return stored;
    });
    return { partition, read };
  }
  /** The read after a change: a failure keeps what was last read, the change is already saved. */
  private async readAfterWork(context: ServiceBusinessContext, postId: string) {
    try {
      return (await this.readThread(context, postId)).partition;
    } catch (error) {
      this.assert(context);
      if (error instanceof ServiceApiError && error.code === 'AUTH_REQUIRED') throw error;
      return this.options.store.read(this.scope(context));
    }
  }
  /** Writes one server verdict into the stored post. The post may have changed meanwhile. */
  private static apply(post: StoredDailyPost, requestId: string | null, verdict: Verdict) {
    if (verdict.kind === 'published') {
      post.published = { sentAt: verdict.sentAt };
      // A published post shows the kind it went out with, not one its draft got after a cancel.
      if (verdict.sentKind === null) delete post.postKind;
      else if (verdict.sentKind) post.postKind = verdict.sentKind;
      post.send = null;
      post.sentBefore = false;
      return;
    }
    if (!post.send || post.send.request.requestId !== requestId) return;
    if (verdict.kind === 'draft') {
      post.send = null;
      post.sentBefore = true;
    } else if (verdict.kind === 'waiting' && verdict.note !== 'unconfirmed') {
      post.send.confirmed = true;
      post.send.sentAt = verdict.sentAt;
    }
  }
  private remember(post: StoredDailyPost, verdict: Verdict) {
    if (verdict.kind === 'waiting' && post.send)
      this.remote.set(post.id, {
        requestId: post.send.request.requestId,
        note: verdict.note,
        started: verdict.started,
      });
    else if (verdict.kind !== 'unchanged') this.remote.delete(post.id);
  }
  /**
   * The post is already on Threads through another send, so the send this PC still holds is
   * withdrawn. Best effort: if the phone has started it too, nothing here can stop it.
   */
  private async withdraw(context: ServiceBusinessContext, verdict: Verdict) {
    if (verdict.kind !== 'published' || !verdict.leftover) return;
    const { requestId, row } = verdict.leftover;
    try {
      if (row) await this.request(context, 'recall', row.id, { expectedVersion: row.version });
      else await this.request(context, 'cancel-request', requestId, {});
    } catch (error) {
      if (!(error instanceof ServiceApiError) || error.status < 400 || error.status >= 500)
        throw error;
    }
  }
  /** Asks the server about every post whose outcome is still open. */
  private async refresh(context: ServiceBusinessContext): Promise<DailyPartition> {
    const scope = this.scope(context);
    const before = await this.options.store.read(scope);
    const open = before.posts.filter((post) => !post.published && (post.send || post.sentBefore));
    const verdicts: { id: string; requestId: string | null; verdict: Verdict }[] = [];
    for (const post of open) {
      const verdict = dailyVerdict(post, await this.list(context, post.id, post.send?.request));
      await this.withdraw(context, verdict);
      this.remember(post, verdict);
      verdicts.push({ id: post.id, requestId: post.send?.request.requestId ?? null, verdict });
    }
    if (!verdicts.some((item) => item.verdict.kind !== 'unchanged')) return before;
    this.assert(context);
    return this.options.store.update(scope, (partition) => {
      for (const item of verdicts) {
        const post = partition.posts.find((candidate) => candidate.id === item.id);
        if (post && !post.published) DailyController.apply(post, item.requestId, item.verdict);
      }
      return partition;
    });
  }
  /** Runs one action and always answers with the best view that can still be read. */
  private async respond(
    action: (context: ServiceBusinessContext) => Promise<DailyPartition>,
    seen?: (context: ServiceBusinessContext, partition: DailyPartition) => void,
  ): Promise<DailyResult> {
    let context: ServiceBusinessContext | undefined;
    try {
      context = await this.options.client.getBusinessContext();
      const partition = await action(context);
      seen?.(context, partition);
      await this.trackMedia(context, partition);
      return { status: 'ok', view: this.view(partition), problem: null };
    } catch (error) {
      let view = EMPTY;
      if (context)
        try {
          this.assert(context);
          const partition = await this.options.store.read(this.scope(context));
          seen?.(context, partition);
          await this.trackMedia(context, partition);
          view = this.view(partition);
        } catch {
          /* No data is shown after an auth change or when the file cannot be read. */
        }
      return { status: 'error', view, problem: safeProblem(error) };
    }
  }
  private mutate(
    action: (context: ServiceBusinessContext) => Promise<DailyPartition>,
    seen?: (context: ServiceBusinessContext, partition: DailyPartition) => void,
  ) {
    if (this.mutating)
      return this.respond(() => fail('daily_busy', '진행 중인 작업이 끝난 뒤 시도하세요.'), seen);
    this.mutating = true;
    return this.respond(async (context) => {
      // A sync that is under way finishes first, so the two never write the file at once.
      await this.syncing?.catch(() => {});
      return action(context);
    }, seen).finally(() => {
      this.mutating = false;
    });
  }

  state(): Promise<DailyResult> {
    return this.respond(async (context) => {
      // Before a sync, which may create a `daily.json` a moved PC does not have yet.
      await this.sweepMedia(context);
      // A change in progress has the file; this read then shows what is stored.
      if (!this.mutating) {
        this.syncing ??= this.sync(context).finally(() => {
          this.syncing = null;
        });
        await this.syncing;
      }
      const partition = await this.refresh(context);
      await this.readReplySummary(context);
      return partition;
    });
  }

  /** The attachment files of a partition's posts. */
  private static mediaOf(partition: DailyPartition): StoredDailyMedia[] {
    return partition.posts.flatMap((post) => post.media ?? []);
  }
  /** Registers the partition's attachments, so the view knows which files are there. */
  private async trackMedia(context: ServiceBusinessContext, partition: DailyPartition) {
    const media = this.options.media;
    if (!media) return;
    this.assert(context);
    try {
      this.present = media.ready()
        ? await media.track(this.scope(context), DailyController.mediaOf(partition))
        : new Set();
    } catch {
      this.present = new Set();
    }
    try {
      this.assert(context);
    } catch (error) {
      // Signed in as someone else meanwhile: what was just registered is not theirs.
      media.reset();
      this.present = new Set();
      throw error;
    }
  }
  /**
   * Cleans what dialogs of an app that stopped left unsaved, once per run on the first look at
   * the board (2026-11-24). Only with a `daily.json` that exists and reads cleanly: a PC being
   * moved may have its work folder first, and nothing may then look unused.
   */
  private async sweepMedia(context: ServiceBusinessContext) {
    const media = this.options.media;
    if (!media?.ready() || !this.options.store.readExisting) return;
    const scope = this.scope(context);
    const key = JSON.stringify([scope.service, scope.ownerId]);
    if (this.swept.has(key)) return;
    this.swept.add(key);
    try {
      const partition = await this.options.store.readExisting(scope);
      if (partition)
        await media.sweep(
          scope,
          new Set(DailyController.mediaOf(partition).map((file) => file.id)),
        );
    } catch {
      /* What is left is tried again at the next start. */
    }
  }
  /** Runs one attachment call of a post dialog for the signed-in user. */
  private async withMedia(
    work: (media: MediaLibrary, scope: DailyScope) => Promise<DailyMediaResult>,
  ): Promise<DailyMediaResult> {
    try {
      const media = this.options.media;
      if (!media?.ready())
        return fail(
          'daily_media_unavailable',
          '작업 폴더를 지정하면 이미지·영상을 첨부할 수 있습니다.',
        );
      const context = await this.options.client.getBusinessContext();
      const result = await work(media, this.scope(context));
      this.assert(context);
      return result;
    } catch (error) {
      return { status: 'error', selectionId: null, media: [], problem: safeProblem(error) };
    }
  }
  /** The file picker of a post dialog (2026-11-24). */
  pickMedia(input: unknown): Promise<DailyMediaResult> {
    return this.withMedia((media, scope) => media.pick(scope, input));
  }
  /** Files dropped on a post dialog (2026-11-24). */
  addMedia(input: unknown): Promise<DailyMediaResult> {
    return this.withMedia((media, scope) => media.add(scope, input));
  }
  /** What a post dialog added before it closed without saving (2026-11-24). */
  async discardMedia(input: unknown): Promise<void> {
    const media = this.options.media;
    if (!media) return;
    try {
      const context = await this.options.client.getBusinessContext();
      await media.discard(this.scope(context), input);
    } catch {
      /* A folder left behind is cleaned at the next start. */
    }
  }
  /**
   * The stored attachments for a dialog's `ids`: files the post has and files the dialog added.
   * Runs inside a store update, against what the file holds then.
   */
  private chosen(
    scope: DailyScope,
    selectionId: string | undefined,
    ids: readonly string[],
    existing: readonly StoredDailyMedia[],
  ): StoredDailyMedia[] {
    if (!ids.length) return [];
    const media = this.options.media;
    const staged = selectionId && media?.ready() ? media.staged(scope, selectionId) : null;
    return ids.map(
      (id) =>
        existing.find((file) => file.id === id) ??
        staged?.get(id) ??
        (media?.ready()
          ? fail('daily_media', '첨부한 파일을 찾을 수 없습니다. 다시 넣어 주세요.')
          : fail(
              'daily_media_unavailable',
              '작업 폴더를 지정하면 이미지·영상을 첨부할 수 있습니다.',
            )),
    );
  }
  /** After a save: the dialog's added files that the post kept stay; the rest go. */
  private async settleSelection(
    scope: DailyScope,
    selectionId: string | undefined,
    kept: readonly string[],
  ) {
    if (!selectionId || !this.options.media) return;
    await this.options.media.commit(scope, selectionId, new Set(kept)).catch(() => {});
  }
  /** Deletes the files of attachments `daily.json` no longer has. */
  private async removeMedia(scope: DailyScope, files: readonly StoredDailyMedia[]) {
    if (!files.length || !this.options.media) return;
    await this.options.media.remove(scope, files).catch(() => {});
  }

  /** The replies of one published post, read from the server when its window opens or after work. */
  replies(input: unknown): Promise<DailyRepliesResult> {
    if (!isObject(input) || !exactKeys(input, ['postId']) || !uuid(input.postId))
      return this.withThread(null, invalid);
    const postId = input.postId;
    return this.withThread(postId, async (context) => {
      // The window's head shows the latest auto-reply run, which may have moved since the board.
      await this.readReplySummary(context);
      const { partition, read } = await this.readThread(context, postId);
      // Opening the window is the look: what it shows now is no longer new on the card.
      const seen = partition.replySeen?.find((item) => item.postId === postId);
      this.seenBefore.set(postId, seen?.fetchedAt ?? null);
      const count = read.replies.filter((reply) => !reply.ownedByMe).length;
      if (!read.fetchedAt || (seen?.fetchedAt === read.fetchedAt && seen.count === count))
        return partition;
      const next = { postId, fetchedAt: read.fetchedAt, count };
      this.assert(context);
      return this.options.store.update(this.scope(context), (stored) => {
        stored.replySeen = [
          ...(stored.replySeen ?? []).filter((item) => item.postId !== postId),
          next,
        ];
        return stored;
      });
    });
  }

  /**
   * Writes in Korean the replies of one post that have none, in one ChatGPT call of up to 4,000
   * characters; the rest waits for the next press. Long-running like `generate`.
   */
  async translateReplies(input: unknown): Promise<DailyRepliesResult> {
    if (
      !isObject(input) ||
      !uuid(input.postId) ||
      !(
        exactKeys(input, ['postId']) ||
        (exactKeys(input, ['postId', 'threadsId']) && threadsId(input.threadsId))
      )
    )
      return this.withThread(null, invalid);
    const postId = input.postId;
    // One reply from its own button, or every reply still without Korean.
    const only = typeof input.threadsId === 'string' ? input.threadsId : null;
    if (this.generating)
      return this.withThread(postId, () =>
        fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'),
      );
    this.translatingRepliesPostId = postId;
    try {
      return await this.withThread(postId, async (context) => {
        const scope = this.scope(context);
        let read: ThreadRead;
        let batch: DailyReply[];
        let renderings: { id: string; korean: string }[];
        try {
          const before = await this.options.store.read(scope);
          const post = before.posts.find((item) => item.id === postId);
          if (!post) return fail('daily_post', '글을 찾을 수 없습니다.');
          const persona = before.personas.find((p) => p.id === post.personaId);
          if (!persona || persona.language === 'ko') return invalid();
          const settled = await this.readThread(context, postId);
          read = settled.read;
          const replies = DailyController.thread(postId, settled.partition, read).replies;
          batch = dailyReplyBatch(
            only === null ? replies : replies.filter((reply) => reply.threadsId === only),
          );
          if (!batch.length) fail('daily_replies_translated', '한국어 뜻을 만들 댓글이 없습니다.');
          renderings = await this.options.translateReplies(
            persona,
            post.text,
            batch.map((reply) => ({ id: reply.threadsId, text: reply.text })),
          );
        } finally {
          // Every view built from here on, for success or failure, shows the work as over.
          this.translatingRepliesPostId = null;
        }
        this.assert(context);
        if (!renderings.every((item) => validDailyTranslation(item.korean)))
          fail('daily_generation', '한국어 뜻의 형식을 확인하지 못했습니다. 다시 시도하세요.');
        return this.options.store.update(scope, (partition) => {
          // A post deleted meanwhile keeps no renderings.
          if (!partition.posts.some((post) => post.id === postId)) return partition;
          const notes = (partition.replyNotes ??= []);
          for (const { id, korean } of renderings) {
            const reply = batch.find((item) => item.threadsId === id);
            if (!reply) continue;
            const note = { postId, threadsId: id, text: reply.text, translation: korean };
            const index = notes.findIndex(
              (item) => item.postId === postId && item.threadsId === id,
            );
            if (index >= 0) notes[index] = note;
            else notes.push(note);
          }
          return partition;
        });
      });
    } finally {
      this.translatingRepliesPostId = null;
    }
  }

  /** Opens on Threads one reply of the replies last read; no address comes from the window. */
  async openReplyLink(input: unknown): Promise<DailyLinkResult> {
    const last =
      isObject(input) && typeof input.postId === 'string'
        ? this.reads.get(input.postId)
        : undefined;
    const scope = await this.options.client
      .getBusinessContext()
      .then((context) => JSON.stringify(this.scope(context)))
      .catch(() => null);
    const url =
      isObject(input) &&
      exactKeys(input, ['postId', 'threadsId']) &&
      last &&
      last.scope === scope &&
      typeof input.threadsId === 'string'
        ? (last.read.replies.find((reply) => reply.threadsId === input.threadsId)?.permalink ??
          undefined)
        : undefined;
    if (!url || !threadsLink(url))
      return {
        status: 'error',
        problem: {
          code: 'link_invalid',
          message: 'Threads 링크를 열 수 없습니다. 댓글 창을 다시 열어 주세요.',
        },
      };
    try {
      await this.options.openExternal(url);
      return { status: 'ok', problem: null };
    } catch {
      return {
        status: 'error',
        problem: {
          code: 'link_open_failed',
          message: '브라우저에서 링크를 열지 못했습니다. 기본 브라우저 설정을 확인하세요.',
        },
      };
    }
  }

  savePersona(input: unknown): Promise<DailyResult> {
    return this.mutate(async (context) => {
      if (
        !isObject(input) ||
        !exactKeys(input, [
          'name',
          'accountId',
          'language',
          'description',
          ...(input.personaId === undefined ? [] : ['personaId']),
        ]) ||
        (input.personaId !== undefined && !uuid(input.personaId)) ||
        typeof input.name !== 'string' ||
        typeof input.description !== 'string' ||
        !validId(input.accountId) ||
        !LANGUAGES.includes(input.language as CaptionLanguage)
      )
        return invalid();
      const name = input.name.trim();
      const description = input.description.trim();
      if (!name || name.length > DAILY_NAME_LIMIT)
        fail('daily_persona_name', `페르소나 이름을 ${DAILY_NAME_LIMIT}자 이내로 입력하세요.`);
      if (!description || description.length > DAILY_DESCRIPTION_LIMIT)
        fail(
          'daily_persona_description',
          `페르소나 설명을 ${DAILY_DESCRIPTION_LIMIT}자 이내로 입력하세요.`,
        );
      const accountId = input.accountId;
      const language = input.language as CaptionLanguage;
      const personaId = input.personaId as string | undefined;
      const accounts = await this.accounts(context);
      if (!accounts.some((account) => account.id === accountId))
        fail('daily_account', '본인이 등록한 게시 계정을 선택하세요.');
      const scope = this.scope(context);
      /** The rules this PC keeps; returns the stored persona when one is being changed. */
      const allowed = (partition: DailyPartition) => {
        if (partition.personas.some((p) => p.accountId === accountId && p.id !== personaId))
          fail('daily_account_taken', '다른 페르소나가 이미 쓰고 있는 계정입니다.');
        if (!personaId) return null;
        const persona = partition.personas.find((p) => p.id === personaId);
        if (!persona) return fail('daily_persona', '페르소나를 찾을 수 없습니다.');
        if (
          persona.accountId !== accountId &&
          partition.posts.some((post) => post.personaId === personaId) &&
          accounts.some((account) => account.id === persona.accountId)
        )
          fail('daily_account_locked', '글이 있는 페르소나는 연동 계정을 바꿀 수 없습니다.');
        return persona;
      };
      const stored = allowed(await this.options.store.read(scope));
      const id = stored?.id ?? randomUUID();
      const createdAt = stored?.createdAt ?? this.now();
      const fields = { name, accountId, language, description };
      // The server first, then this PC: the phone must never lag behind what the board shows.
      let synced = true;
      try {
        const create = () =>
          this.personas(context, 'create', undefined, { id, ...fields, createdAt });
        if (!stored) await create();
        else
          await this.personas(context, 'update', id, fields).catch((error) =>
            error instanceof ServiceApiError && error.code === 'PERSONA_NOT_FOUND'
              ? create()
              : Promise.reject(error),
          );
      } catch (error) {
        if (!noPersonaStore(error) || stored?.synced === true) {
          // The answer may have been lost after the server saved it; show what is really there.
          await this.sync(context).catch(() => {});
          throw error;
        }
        synced = false;
      }
      return this.options.store.update(scope, (partition) => {
        const persona = allowed(partition);
        if (persona) Object.assign(persona, fields, { synced });
        else partition.personas.push({ id, ...fields, createdAt, synced });
        return partition;
      });
    });
  }

  deletePersona(input: unknown): Promise<DailyResult> {
    return this.mutate(async (context) => {
      if (!isObject(input) || !exactKeys(input, ['personaId']) || !uuid(input.personaId))
        return invalid();
      const personaId = input.personaId;
      if (this.generatingPersonaId === personaId)
        fail('daily_busy', '글 생성이 끝난 뒤 삭제하세요.');
      if (this.options.images?.busy(personaId))
        fail('daily_busy', '이 페르소나의 이미지 만들기가 끝난 뒤 삭제하세요.');
      const scope = this.scope(context);
      const allowed = (partition: DailyPartition) => {
        const persona = partition.personas.find((p) => p.id === personaId);
        if (!persona) return fail('daily_persona', '페르소나를 찾을 수 없습니다.');
        if (partition.posts.some((post) => post.personaId === personaId && post.send))
          fail('daily_persona_waiting', '휴대폰 대기 중인 글을 먼저 취소하세요.');
        const posts = new Set(
          partition.posts.filter((post) => post.personaId === personaId).map((post) => post.id),
        );
        if ((partition.answers ?? []).some((answer) => answer.send && posts.has(answer.postId)))
          fail('daily_persona_answers', '답글을 먼저 취소하거나 올려 주세요.');
        return persona;
      };
      const stored = allowed(await this.options.store.read(scope));
      // The server first: a persona left only there would come back at the next sync anyway.
      await this.personas(context, 'delete', personaId).catch((error) =>
        noPersonaStore(error) && stored.synced !== true ? undefined : Promise.reject(error),
      );
      let removed: StoredDailyMedia[] = [];
      const after = await this.options.store.update(scope, (partition) => {
        allowed(partition);
        removed = partition.posts
          .filter((post) => post.personaId === personaId)
          .flatMap((post) => post.media ?? []);
        partition.personas = partition.personas.filter((p) => p.id !== personaId);
        partition.posts = partition.posts.filter((post) => post.personaId !== personaId);
        // The drafts and renderings of its posts go with them.
        const posts = new Set(partition.posts.map((post) => post.id));
        if (partition.answers)
          partition.answers = partition.answers.filter((answer) => posts.has(answer.postId));
        if (partition.replyNotes)
          partition.replyNotes = partition.replyNotes.filter((note) => posts.has(note.postId));
        if (partition.replySeen)
          partition.replySeen = partition.replySeen.filter((seen) => posts.has(seen.postId));
        return partition;
      });
      // The attachments of its posts go once the file no longer has them (2026-11-24).
      await this.removeMedia(scope, removed);
      await this.options.images?.remove(scope, personaId).catch(() => {});
      return after;
    });
  }

  /**
   * Keeps the persona's mode (2026-11-27). It is this PC's alone: the mode is never sent to the
   * server, and as one write of the file it waits for no send or save. Refused while the persona's
   * posts are generated, whose button the mode would replace.
   */
  setMode(input: unknown): Promise<DailyResult> {
    this.modeWrites += 1;
    return this.respond(async (context) => {
      if (
        !isObject(input) ||
        !exactKeys(input, ['personaId', 'mode']) ||
        !uuid(input.personaId) ||
        (input.mode !== 'text' && input.mode !== 'image')
      )
        return invalid();
      const personaId = input.personaId;
      const mode = input.mode;
      if (this.generatingPersonaId === personaId)
        fail('daily_busy', '글 생성이 끝난 뒤 모드를 바꾸세요.');
      this.assert(context);
      return this.options.store.update(this.scope(context), (partition) => {
        const persona = partition.personas.find((p) => p.id === personaId);
        if (!persona) return fail('daily_persona', '페르소나를 찾을 수 없습니다.');
        persona.mode = mode;
        return partition;
      });
    }).finally(() => {
      this.modeWrites -= 1;
    });
  }

  /**
   * The persona bound to one of the user's accounts, or null. Read for a caption or a comment
   * written as that persona; a file that cannot be read throws rather than reading as "none".
   */
  async persona(accountId: string): Promise<DailyPersona | null> {
    const context = await this.options.client.getBusinessContext();
    const partition = await this.options.store.read(this.scope(context));
    this.assert(context);
    return partition.personas.find((persona) => persona.accountId === accountId) ?? null;
  }

  /** Long-running, so it does not hold the mutation lock. One generation at a time. */
  async generate(input: unknown): Promise<DailyResult> {
    if (this.generating)
      return this.respond(() => fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'));
    if (!isObject(input) || !exactKeys(input, ['personaId']) || !uuid(input.personaId))
      return this.respond(invalid);
    const personaId = input.personaId;
    this.generatingPersonaId = personaId;
    try {
      return await this.respond(async (context) => {
        const scope = this.scope(context);
        let drafts: DailyDraft[];
        try {
          const before = await this.options.store.read(scope);
          const persona = before.personas.find((p) => p.id === personaId);
          if (!persona) return fail('daily_persona', '페르소나를 찾을 수 없습니다.');
          drafts = await this.options.generate(
            persona,
            recentTexts(before, personaId),
            localDate(new Date(this.now())),
          );
        } finally {
          // Every view built from here on, for success or failure, shows the work as over.
          this.generatingPersonaId = null;
        }
        this.assert(context);
        if (
          !drafts.length ||
          !drafts.every(
            (draft) =>
              validDailyText(draft.text) &&
              (draft.translation === null || validDailyTranslation(draft.translation)),
          )
        )
          fail('daily_generation', '생성된 글의 형식을 확인하지 못했습니다. 다시 시도하세요.');
        const createdAt = this.now();
        return this.options.store.update(scope, (partition) => {
          if (!partition.personas.some((p) => p.id === personaId))
            fail('daily_persona', '페르소나를 찾을 수 없습니다.');
          for (const draft of drafts)
            partition.posts.push({
              id: randomUUID(),
              personaId,
              text: draft.text,
              translation: draft.translation,
              postKind: 'daily',
              createdAt,
              send: null,
              sentBefore: false,
              published: null,
            });
          return partition;
        });
      });
    } finally {
      this.generatingPersonaId = null;
    }
  }

  /** Writes a caption for a draft from its window's images. Long-running like `generate`. */
  async writeCaption(input: unknown): Promise<DailyCaptionResult> {
    const { media, writeCaption: write } = this.options;
    if (
      !isObject(input) ||
      !exactKeys(input, [
        'postId',
        'media',
        ...(input.selectionId === undefined ? [] : ['selectionId']),
      ]) ||
      !uuid(input.postId) ||
      !mediaInput(input.media) ||
      !input.media?.length ||
      input.media.length > DAILY_CAPTION_IMAGES ||
      (input.selectionId !== undefined && !mediaId(input.selectionId)) ||
      !media ||
      !write
    )
      return this.respond(invalid);
    if (this.generating)
      return this.respond(() => fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'));
    const { postId, media: ids, selectionId } = input;
    let caption: DailyDraft | undefined;
    this.describing = true;
    try {
      const result = await this.respond(async (context) => {
        const scope = this.scope(context);
        const before = await this.options.store.read(scope);
        const post = before.posts.find((item) => item.id === postId);
        const persona = before.personas.find((p) => p.id === post?.personaId);
        if (!post || !persona) return fail('daily_post', '글을 찾을 수 없습니다.');
        const files = this.chosen(scope, selectionId, ids, post.media ?? []);
        const source = media.uploadSource(scope);
        if (!source || files.some((file) => file.kind !== 'image')) return invalid();
        caption = await write(
          persona,
          recentTexts(before, persona.id, postId),
          files.map((file) => join(source.root, ...file.relativePath.split('/'))),
        );
        this.assert(context);
        return this.options.store.read(scope);
      });
      return result.status === 'ok' ? { ...result, caption } : result;
    } finally {
      this.describing = false;
    }
  }

  /** Writes every item of an image for a post of the persona. Long-running like `generate`. */
  async writeImageItems(input: unknown): Promise<ImageItemsResult> {
    if (
      !isObject(input) ||
      !exactKeys(input, ['personaId', 'shot']) ||
      !uuid(input.personaId) ||
      (input.shot !== 'full' && input.shot !== 'air') ||
      !this.options.writeItems ||
      !this.options.images
    )
      return this.respond(invalid);
    if (this.generating)
      return this.respond(() => fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'));
    const { personaId, shot } = input;
    const { writeItems: write, images } = this.options;
    let items: ImageItems | undefined;
    this.describing = true;
    try {
      const result = await this.respond(async (context) => {
        const scope = this.scope(context);
        const before = await this.options.store.read(scope);
        const persona = before.personas.find((p) => p.id === personaId);
        if (!persona) return fail('daily_persona', '페르소나를 찾을 수 없습니다.');
        const known = {
          today: localDate(new Date(this.now())),
          ...(await images.about(scope, personaId)),
        };
        items = await write(persona, known, shot);
        this.assert(context);
        return this.options.store.read(scope);
      });
      return result.status === 'ok' ? { ...result, items } : result;
    } finally {
      this.describing = false;
    }
  }

  /**
   * Makes a draft without text from images of the image window (2026-12-07). They stay there
   * in use while a post has them, until it is sent (2026-12-08).
   */
  async createImageDraft(input: unknown): Promise<DailyResult> {
    const { images, media } = this.options;
    if (
      !isObject(input) ||
      !exactKeys(input, ['personaId', 'imageIds']) ||
      !uuid(input.personaId) ||
      !mediaInput(input.imageIds) ||
      !input.imageIds?.length ||
      !images ||
      !media
    )
      return this.respond(invalid);
    const { personaId, imageIds } = input;
    // A post being written in another language still needs its own attachments.
    if (this.composing || this.mutating || this.drafting)
      return this.respond(() => fail('daily_busy', '진행 중인 작업이 끝난 뒤 시도하세요.'));
    this.drafting = true;
    try {
      let scope: DailyScope | undefined;
      let selectionId: string | null = null;
      let ids: string[] = [];
      const staged = await this.respond(async (context) => {
        scope = this.scope(context);
        const { posts } = await this.options.store.read(scope);
        const attached = new Set(posts.flatMap((post) => (post.media ?? []).map(({ id }) => id)));
        const files = await images.chosen(scope, personaId, imageIds, attached);
        const result = await media.add(
          scope,
          { room: DAILY_MEDIA_LIMIT, paths: files.map((file) => file.path) },
          files.map((file) => file.name),
        );
        if (!result.selectionId)
          return fail(
            result.problem?.code ?? 'daily_media_failed',
            result.problem?.message ?? '사진을 첨부하지 못했습니다. 잠시 후 시도해 주세요.',
          );
        selectionId = result.selectionId;
        ids = result.media.map((file) => file.id);
        this.assert(context);
        // Before the draft: it means nothing until a post has these attachments.
        const copies = new Map(imageIds.map((id, index) => [id, ids[index]]));
        await images.attach(scope, personaId, copies).catch(() => {});
        return this.options.store.read(scope);
      });
      const result =
        staged.status === 'ok'
          ? await this.addPost({
              personaId,
              text: '',
              fromKorean: false,
              postKind: 'image',
              media: ids,
              selectionId,
            })
          : staged;
      if (scope && selectionId && result.status !== 'ok')
        await media.discard(scope, { selectionId });
      return result;
    } finally {
      this.drafting = false;
    }
  }

  /**
   * Adds a draft the user wrote. A Korean draft for a persona of another language is written in
   * that language first (long-running like `generate`) and kept as the post's Korean rendering.
   */
  async addPost(input: unknown): Promise<DailyResult> {
    if (
      !isObject(input) ||
      !exactKeys(input, [
        'personaId',
        'text',
        'fromKorean',
        ...(input.topic === undefined ? [] : ['topic']),
        ...(input.postKind === undefined ? [] : ['postKind']),
        ...(input.media === undefined ? [] : ['media']),
        ...(input.selectionId === undefined ? [] : ['selectionId']),
      ]) ||
      !uuid(input.personaId) ||
      typeof input.text !== 'string' ||
      typeof input.fromKorean !== 'boolean' ||
      (input.topic !== undefined && typeof input.topic !== 'string') ||
      (input.postKind !== undefined && !postKindInput(input.postKind)) ||
      !mediaInput(input.media) ||
      (input.selectionId !== undefined && !mediaId(input.selectionId))
    )
      return this.respond(invalid);
    // An image draft holds nothing ChatGPT is writing, so it is added meanwhile (2026-12-07).
    if (input.postKind === 'image' && !input.fromKorean ? this.composing : this.generating)
      return this.respond(() => fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'));
    // Checked before ChatGPT is asked to write a Korean draft in the persona's language.
    const topic = typeof input.topic === 'string' ? dailyTopicValue(input.topic) : '';
    const topicProblem = topic ? dailyTopicProblem(topic) : null;
    if (topicProblem) return this.respond(() => fail('daily_topic', topicProblem));
    const personaId = input.personaId;
    const postKind: DailyPostKind = input.postKind ?? 'daily';
    const written = input.text.trim();
    const ids = input.media ?? [];
    const selectionId = input.selectionId;
    const add = async (scope: DailyScope, text: string, translation: string | null) => {
      const createdAt = this.now();
      const partition = await this.options.store.update(scope, (partition) => {
        if (!partition.personas.some((p) => p.id === personaId))
          fail('daily_persona', '페르소나를 찾을 수 없습니다.');
        const media = this.chosen(scope, selectionId, ids, []);
        partition.posts.push({
          id: randomUUID(),
          personaId,
          text,
          translation,
          ...(topic ? { topic } : {}),
          postKind,
          ...(media.length ? { media } : {}),
          createdAt,
          send: null,
          sentBefore: false,
          published: null,
        });
        return partition;
      });
      await this.settleSelection(scope, selectionId, ids);
      return partition;
    };
    // With attachments the text may be empty, and an empty text has nothing to write in the
    // persona's language (2026-11-24).
    if (!input.fromKorean || (!written && ids.length))
      return this.mutate(async (context) => {
        if (!validDailyBody(written, ids.length > 0))
          fail('daily_text', '본문은 1~500자로 작성하세요.');
        return add(this.scope(context), written, null);
      });
    this.composing = true;
    try {
      return await this.respond(async (context) => {
        const scope = this.scope(context);
        let text: string;
        try {
          if (!validDailyText(written)) fail('daily_text', '본문은 1~500자로 작성하세요.');
          const before = await this.options.store.read(scope);
          const persona = before.personas.find((p) => p.id === personaId);
          if (!persona) return fail('daily_persona', '페르소나를 찾을 수 없습니다.');
          if (persona.language === 'ko') return invalid();
          const limit = DAILY_KOREAN_DRAFT_LIMIT[persona.language];
          if (dailyTextLength(written) > limit)
            fail('daily_text', `한국어 본문은 ${limit}자까지 쓸 수 있습니다.`);
          text = await this.options.compose(persona, written);
        } finally {
          this.composing = false;
        }
        this.assert(context);
        if (!validDailyText(text))
          fail('daily_generation', '바꾼 글의 형식을 확인하지 못했습니다. 다시 시도하세요.');
        return add(scope, text, written);
      });
    } finally {
      this.composing = false;
    }
  }

  savePost(input: unknown): Promise<DailyResult> {
    return this.mutate(async (context) => {
      if (
        !isObject(input) ||
        !exactKeys(input, [
          'postId',
          'text',
          ...(input.translation === undefined ? [] : ['translation']),
          ...(input.topic === undefined ? [] : ['topic']),
          ...(input.postKind === undefined ? [] : ['postKind']),
          ...(input.media === undefined ? [] : ['media']),
          ...(input.selectionId === undefined ? [] : ['selectionId']),
        ]) ||
        !uuid(input.postId) ||
        typeof input.text !== 'string' ||
        (input.translation !== undefined && !validDailyTranslation(input.translation)) ||
        (input.topic !== undefined && typeof input.topic !== 'string') ||
        (input.postKind !== undefined && !postKindInput(input.postKind)) ||
        !mediaInput(input.media) ||
        (input.selectionId !== undefined && !mediaId(input.selectionId))
      )
        return invalid();
      // Nothing is edited while ChatGPT writes; the board does not open the editor either.
      if (this.generating) fail('daily_busy', '글 생성이 끝난 뒤 수정하세요.');
      const text = input.text.trim();
      const topic = typeof input.topic === 'string' ? dailyTopicValue(input.topic) : undefined;
      const topicProblem = topic ? dailyTopicProblem(topic) : null;
      if (topicProblem) fail('daily_topic', topicProblem);
      const postId = input.postId;
      const postKind = input.postKind;
      const translation = input.translation as string | undefined;
      const ids = input.media;
      const selectionId = input.selectionId;
      const scope = this.scope(context);
      let removed: StoredDailyMedia[] = [];
      const partition = await this.options.store.update(scope, (partition) => {
        const post = partition.posts.find((item) => item.id === postId);
        if (!post) return fail('daily_post', '글을 찾을 수 없습니다.');
        if (post.send || post.published) fail('daily_post_sent', '초안만 수정할 수 있습니다.');
        const before = post.media ?? [];
        const media = ids === undefined ? before : this.chosen(scope, selectionId, ids, before);
        if (!validDailyBody(text, media.length > 0))
          fail('daily_text', '본문은 1~500자로 작성하세요.');
        removed = before.filter((file) => !media.some((item) => item.id === file.id));
        // The Korean rendering described the old text; an edited post no longer has one.
        if (post.text !== text) post.translation = null;
        if (translation !== undefined) post.translation = translation;
        post.text = text;
        if (topic !== undefined) post.topic = topic || null;
        if (postKind !== undefined) post.postKind = postKind;
        if (media.length) post.media = media;
        else delete post.media;
        return partition;
      });
      await this.settleSelection(scope, selectionId, ids ?? []);
      // A removed attachment's file goes once the file no longer points to it (2026-11-24).
      await this.removeMedia(scope, removed);
      return partition;
    });
  }

  /**
   * Writes the Korean rendering of a post in another language: after an edit dropped the old
   * one, or for a post made before renderings existed. Long-running like `generate`.
   */
  async translatePost(input: unknown): Promise<DailyResult> {
    if (this.generating)
      return this.respond(() => fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'));
    if (!isObject(input) || !exactKeys(input, ['postId']) || !uuid(input.postId))
      return this.respond(invalid);
    const postId = input.postId;
    this.translatingPostId = postId;
    try {
      return await this.respond(async (context) => {
        const scope = this.scope(context);
        let text: string;
        let translation: string;
        try {
          const before = await this.options.store.read(scope);
          const post = before.posts.find((item) => item.id === postId);
          if (!post) return fail('daily_post', '글을 찾을 수 없습니다.');
          const persona = before.personas.find((p) => p.id === post.personaId);
          if (!persona || persona.language === 'ko') return invalid();
          // A post of only images or videos has nothing to say in Korean (2026-11-24).
          if (!post.text.trim())
            fail('daily_text', '본문이 없는 글은 한국어 뜻을 만들 수 없습니다.');
          text = post.text;
          translation = await this.options.translate(persona, text);
        } finally {
          // Every view built from here on, for success or failure, shows the work as over.
          this.translatingPostId = null;
        }
        this.assert(context);
        if (!validDailyTranslation(translation))
          fail('daily_generation', '한국어 뜻의 형식을 확인하지 못했습니다. 다시 시도하세요.');
        return this.options.store.update(scope, (partition) => {
          const post = partition.posts.find((item) => item.id === postId);
          // A post edited or deleted meanwhile does not get the rendering of its old text.
          if (post && post.text === text) post.translation = translation;
          return partition;
        });
      });
    } finally {
      this.translatingPostId = null;
    }
  }

  deletePost(input: unknown): Promise<DailyResult> {
    return this.mutate(async (context) => {
      if (!isObject(input) || !exactKeys(input, ['postId']) || !uuid(input.postId))
        return invalid();
      const postId = input.postId;
      const scope = this.scope(context);
      let removed: StoredDailyMedia[] = [];
      const partition = await this.options.store.update(scope, (partition) => {
        const post = partition.posts.find((item) => item.id === postId);
        if (!post) return fail('daily_post', '글을 찾을 수 없습니다.');
        // A published post may go from this PC too (2026-11-24, the user's call); Threads and the
        // server keep theirs. A post on its way to the phone stays until its send is taken back.
        if (post.send)
          fail(
            'daily_post_sent',
            '휴대폰 대기 중인 글은 지울 수 없습니다. 전송을 먼저 취소하세요.',
          );
        if ((partition.answers ?? []).some((answer) => answer.postId === postId && answer.send))
          fail('daily_post_answers', '답글을 먼저 취소하거나 올려 주세요.');
        removed = post.media ?? [];
        partition.posts = partition.posts.filter((item) => item.id !== postId);
        // Its answers and renderings go with it, as when its persona is deleted.
        if (partition.answers)
          partition.answers = partition.answers.filter((answer) => answer.postId !== postId);
        if (partition.replyNotes)
          partition.replyNotes = partition.replyNotes.filter((note) => note.postId !== postId);
        if (partition.replySeen)
          partition.replySeen = partition.replySeen.filter((seen) => seen.postId !== postId);
        return partition;
      });
      await this.removeMedia(scope, removed);
      return partition;
    });
  }

  /**
   * Fixes the bytes of a post's attachments for upload (2026-11-24) with the checks of
   * 모바일로 보내기. With `expected` (a send being continued) they must be the bytes first sent;
   * the server's ids are then kept, otherwise each file gets a new one.
   */
  private async prepareMedia(
    context: ServiceBusinessContext,
    partition: DailyPartition,
    post: StoredDailyPost,
    requestId: string,
    expected?: PublicationRequest['media'],
  ) {
    const { media, prepareUpload, workDirectory } = this.options;
    const scope = this.scope(context);
    const source = media?.ready() ? media.uploadSource(scope) : null;
    if (!media || !source || !prepareUpload || !workDirectory)
      return fail('daily_media_unavailable', '작업 폴더를 지정한 뒤 보내세요.');
    const files = post.media ?? [];
    // Registered afresh, so a send right after a restart finds its files as well.
    this.present = await media.track(scope, DailyController.mediaOf(partition));
    if (files.some((file) => !this.present.has(file.id)))
      fail('daily_media_missing', '첨부 파일을 찾을 수 없습니다. 작업 폴더를 확인하세요.');
    const directory = await workDirectory(requestId);
    try {
      const prepared = await prepareUpload(
        source,
        files.map((file) => file.id),
        directory,
      );
      const manifest: PublicationRequest['media'] = [];
      for (const [ordinal, file] of prepared.entries())
        manifest.push({
          id: expected?.[ordinal]?.id ?? randomUUID(),
          ordinal,
          kind: file.kind,
          contentType: file.contentType as PublicationRequest['media'][number]['contentType'],
          ...(await preparedFileDigest(file.path)),
        });
      if (expected && !sameMedia(manifest, expected))
        fail(
          'daily_media_changed',
          '첨부 파일이 보낼 때와 달라졌습니다. 전송을 취소한 뒤 다시 보내세요.',
        );
      return { prepared, directory, manifest };
    } catch (error) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  /**
   * Uploads a created post's attachments one by one and completes it (2026-11-24). Each file
   * gets a fresh address, as one large video may take longer than an address lives (15 minutes).
   */
  private async uploadMedia(
    context: ServiceBusinessContext,
    postId: string,
    publication: MobilePublication,
    sent: PublicationRequest,
    files: ThreadsUploadFile[],
  ): Promise<MobilePublication> {
    const total = sent.media.length;
    const step = async <T>(call: () => Promise<T>) => {
      try {
        return await call();
      } catch (error) {
        // The server's request is there; it stays unconfirmed for [다시 보내기] or a cancel.
        if (storageOff(error)) fail('daily_storage_off', STORAGE_OFF);
        throw error;
      }
    };
    for (const [i, media] of sent.media.entries()) {
      this.options.onUpload?.({ postId, done: i, total });
      const [url] = parseUploadUrls(
        await step(() =>
          this.request(context, 'upload-urls', publication.id, { mediaIds: [media.id] }),
        ),
        [media],
      );
      await (this.options.upload ?? uploadPublicationFile)(
        files[i].path,
        media,
        url,
        undefined,
        this.options.client.businessSignal(context),
      );
      this.assert(context);
    }
    this.options.onUpload?.({ postId, done: total, total });
    const completed = parsePublicationResponse(
      await step(() =>
        this.request(context, 'complete', publication.id, {}, completeTimeout(total)),
      ),
      0,
    );
    if (completed.id !== publication.id || !sameMedia(completed.media, sent.media))
      fail('INVALID_RESPONSE', '전송 요청과 서버에 저장된 글이 다릅니다.');
    if (completed.status !== 'ready')
      fail(
        'daily_upload_not_ready',
        '첨부 확인이 끝나지 않았습니다. [다시 보내기]로 이어서 확인하세요.',
      );
    return completed;
  }

  send(input: unknown): Promise<DailyResult> {
    return this.mutate(async (context) => {
      if (
        !isObject(input) ||
        !exactKeys(input, ['postId', ...(input.madeWithAi === undefined ? [] : ['madeWithAi'])]) ||
        !uuid(input.postId) ||
        (input.madeWithAi !== undefined && input.madeWithAi !== true)
      )
        return invalid();
      const { postId, madeWithAi } = input;
      const scope = this.scope(context);
      const before = await this.options.store.read(scope);
      const current = before.posts.find((item) => item.id === postId);
      if (!current) return fail('daily_post', '글을 찾을 수 없습니다.');
      if (current.published) fail('daily_post_sent', '이미 등록된 글입니다.');
      let request = current.send?.request;
      if (!request && current.sentBefore) {
        // The phone may have posted a cancelled send after all. Never send that post again.
        const earlier = dailyVerdict(current, await this.list(context, postId));
        if (earlier.kind === 'published') {
          this.assert(context);
          await this.options.store.update(scope, (partition) => {
            const post = partition.posts.find((item) => item.id === postId);
            if (post && !post.published) DailyController.apply(post, null, earlier);
          });
          fail(
            'daily_post_sent',
            '취소했던 전송이 이미 Threads에 등록되어 다시 보내지 않았습니다.',
          );
        }
      }
      // Attachments are copied out for the upload (2026-11-24); the copies go in any case.
      let prepared: { prepared: ThreadsUploadFile[]; directory: string } | null = null;
      try {
        if (!request) {
          const persona = before.personas.find((p) => p.id === current.personaId);
          const account = (await this.accounts(context)).find((a) => a.id === persona?.accountId);
          if (!persona || !account)
            return fail(
              'daily_account',
              '연동된 게시 계정을 찾을 수 없습니다. 페르소나 설정에서 계정을 다시 연동하세요.',
            );
          const requestId = randomUUID();
          const files = current.media ?? [];
          let media: PublicationRequest['media'] = [];
          if (files.length) {
            const ready = await this.prepareMedia(context, before, current, requestId);
            prepared = ready;
            media = ready.manifest;
          }
          const created: PublicationRequest = {
            requestId,
            accountId: account.id,
            expectedLifecycleVersion: account.lifecycleVersion ?? 1,
            expectedOwnershipVersion: account.ownershipVersion ?? 1,
            source: {
              libraryId: DAILY_LIBRARY_ID,
              postKey: postId,
              draftCreatedAt: this.now(),
              draftRevision: 1,
              commentUpdatedAt: null,
            },
            caption: current.text,
            // Left out without a topic, so a server that does not know the field still takes it.
            ...(current.topic ? { topic: current.topic } : {}),
            // Always sent by this version (2026-11-30); a post written before kinds is daily.
            postKind: current.postKind ?? 'daily',
            // Left out when off; offered only with an attachment (2026-12-07).
            ...(madeWithAi && files.length ? { madeWithAi } : {}),
            comment: null,
            media,
          };
          request = created;
          // The whole request is saved before the network call so a retry can repeat it exactly.
          this.assert(context);
          await this.options.store.update(scope, (partition) => {
            const post = partition.posts.find((item) => item.id === postId);
            if (
              !post ||
              post.send ||
              post.published ||
              post.text !== created.caption ||
              (post.topic ?? undefined) !== created.topic ||
              (post.postKind ?? 'daily') !== created.postKind ||
              JSON.stringify((post.media ?? []).map((file) => file.id)) !==
                JSON.stringify(files.map((file) => file.id))
            )
              fail('daily_post_changed', '보내는 중 글이 변경되었습니다. 다시 확인하세요.');
            post!.send = { request: created, confirmed: false, sentAt: null };
          });
        }
        const sent = request;
        let publication: MobilePublication;
        try {
          publication = parsePublicationResponse(
            await this.request(context, 'create', undefined, sent),
            0,
          );
        } catch (error) {
          if (!storageOff(error)) throw error;
          // The server looks for this request before its storage, so it holds no row of it:
          // the post is a draft again (2026-11-24).
          this.assert(context);
          await this.options.store.update(scope, (partition) => {
            const post = partition.posts.find((item) => item.id === postId);
            if (post?.send?.request.requestId === sent.requestId) post.send = null;
          });
          return fail('daily_storage_off', STORAGE_OFF);
        }
        if (
          publication.requestId !== sent.requestId ||
          publication.accountId !== sent.accountId ||
          publication.caption !== sent.caption ||
          JSON.stringify(publication.source) !== JSON.stringify(sent.source) ||
          publication.comment ||
          !sameMedia(publication.media, sent.media)
        )
          fail('INVALID_RESPONSE', '전송 요청과 서버에 저장된 글이 다릅니다.');
        if (publication.status === 'uploading') {
          // A send being continued prepares the same files again and checks they did not change.
          prepared ??= await this.prepareMedia(
            context,
            before,
            current,
            sent.requestId,
            sent.media,
          );
          publication = await this.uploadMedia(
            context,
            postId,
            publication,
            sent,
            prepared.prepared,
          );
        }
        this.assert(context);
        const accepted = publication;
        await this.options.store.update(scope, (partition) => {
          const post = partition.posts.find((item) => item.id === postId);
          if (post?.send?.request.requestId === sent.requestId) {
            post.send.confirmed = true;
            post.send.sentAt = accepted.sentAt;
          }
        });
        // The post has its own copies; an image that could not go stays in use (2026-12-08).
        if (current.media?.length)
          await this.options.images
            ?.trashSent(
              scope,
              current.personaId,
              current.media.map((file) => file.id),
            )
            .catch(() => {});
        return this.refresh(context);
      } finally {
        if (prepared) {
          this.options.onUpload?.(null);
          await rm(prepared.directory, { recursive: true, force: true }).catch(() => {});
        }
      }
    });
  }

  cancelSend(input: unknown): Promise<DailyResult> {
    return this.mutate(async (context) => {
      if (
        !isObject(input) ||
        !exactKeys(input, ['postId', ...(input.abandon === undefined ? [] : ['abandon'])]) ||
        !uuid(input.postId) ||
        (input.abandon !== undefined && input.abandon !== true)
      )
        return invalid();
      const postId = input.postId;
      const scope = this.scope(context);
      const before = await this.options.store.read(scope);
      const current = before.posts.find((item) => item.id === postId);
      if (!current?.send) return fail('daily_post', '취소할 전송을 찾을 수 없습니다.');
      const requestId = current.send.request.requestId;
      const rows = await this.list(context, postId, current.send.request);
      const verdict = dailyVerdict(current, rows);
      const finish = async (result: Verdict, problem?: ViewError) => {
        await this.withdraw(context, result);
        this.remember(current, result);
        this.assert(context);
        const partition = await this.options.store.update(scope, (stored) => {
          const post = stored.posts.find((item) => item.id === postId);
          if (post && !post.published) DailyController.apply(post, requestId, result);
          return stored;
        });
        if (problem) throw problem;
        return partition;
      };
      if (verdict.kind === 'published')
        return finish(
          verdict,
          new ViewError('daily_post_sent', '이미 Threads에 등록된 글이라 취소할 수 없습니다.'),
        );
      if (verdict.kind === 'draft') return finish(verdict);
      const row = rows.find((item) => item.requestId === requestId);
      if (!row) {
        const response = await this.request(context, 'cancel-request', requestId, {});
        if (!isObject(response) || response.requestCancelled !== true)
          fail('INVALID_RESPONSE', '전송 취소 결과를 확인하지 못했습니다.');
        if (response.publication !== null) {
          const late = parsePublicationResponse(response, 0);
          if (late.status !== 'cancelled' && late.status !== 'expired')
            fail('INVALID_RESPONSE', '전송이 취소되지 않았습니다.');
        }
        return finish({ kind: 'draft' });
      }
      // The view returned with this refusal shows the post as started, so the warning can open.
      if (row.status === 'started' && input.abandon !== true)
        return finish(
          verdict,
          new ViewError(
            'daily_send_started',
            '휴대폰이 이미 등록을 시도한 글입니다. 안내를 확인한 뒤 다시 취소하세요.',
          ),
        );
      const recalled = parsePublicationResponse(
        await this.request(context, 'recall', row.id, {
          expectedVersion: row.version,
          ...(row.status === 'started' ? { abandonUnresolved: true } : {}),
        }),
        0,
      );
      if (recalled.id !== row.id || recalled.status !== 'cancelled')
        fail('INVALID_RESPONSE', '취소 결과를 확인하지 못했습니다.');
      return finish({ kind: 'draft' });
    });
  }

  /**
   * Adds the persona's answer draft to one reply of the replies last read (2026-11-21). A Korean
   * draft for a persona of another language is written in that language first (long-running like
   * `generate`) and kept as its Korean; ChatGPT is never handed the reply it answers.
   */
  async addAnswer(input: unknown): Promise<DailyRepliesResult> {
    if (
      !isObject(input) ||
      !exactKeys(input, ['postId', 'replyThreadsId', 'text', 'fromKorean']) ||
      !uuid(input.postId) ||
      !threadsId(input.replyThreadsId) ||
      typeof input.text !== 'string' ||
      typeof input.fromKorean !== 'boolean'
    )
      return this.withThread(null, invalid);
    const { postId, replyThreadsId, fromKorean } = input;
    if (this.generating)
      return this.withThread(postId, () =>
        fail('daily_busy', '진행 중인 글 생성이 끝난 뒤 시도하세요.'),
      );
    const written = input.text.trim();
    /** The rules this PC keeps; returns the persona and the publication the answer is for. */
    const allowed = (context: ServiceBusinessContext, partition: DailyPartition) => {
      const post = partition.posts.find((item) => item.id === postId);
      const persona = partition.personas.find((p) => p.id === post?.personaId);
      if (!post?.published || !persona) return fail('daily_post', '글을 찾을 수 없습니다.');
      const read = this.read(context, postId);
      const reply = read?.replies.find((item) => item.threadsId === replyThreadsId);
      if (!read || !reply)
        return fail('daily_reply', '댓글을 찾을 수 없습니다. 댓글 창을 다시 열어 주세요.');
      if (reply.ownedByMe) return invalid();
      if (
        (partition.answers ?? []).some(
          (answer) => answer.postId === postId && answer.replyThreadsId === replyThreadsId,
        ) ||
        read.answers.some(
          (answer) => answer.replyThreadsId === replyThreadsId && unfinished(answer.status),
        )
      )
        fail('daily_answer_exists', '이 댓글에는 이미 쓴 답글이 있습니다.');
      if (!validDailyText(written)) fail('daily_text', '본문은 1~500자로 작성하세요.');
      return { persona, publicationId: read.publicationId };
    };
    const add = (context: ServiceBusinessContext, text: string, translation: string | null) => {
      const createdAt = this.now();
      return this.options.store.update(this.scope(context), (partition) => {
        const { publicationId } = allowed(context, partition);
        (partition.answers ??= []).push({
          id: randomUUID(),
          postId,
          publicationId,
          replyThreadsId,
          text,
          translation,
          createdAt,
          send: null,
        });
        return partition;
      });
    };
    if (!fromKorean) return this.withThread(postId, (context) => add(context, written, null), true);
    this.composing = true;
    try {
      return await this.withThread(postId, async (context) => {
        let text: string;
        try {
          const { persona } = allowed(context, await this.options.store.read(this.scope(context)));
          if (persona.language === 'ko') return invalid();
          const limit = DAILY_KOREAN_DRAFT_LIMIT[persona.language];
          if (dailyTextLength(written) > limit)
            fail('daily_text', `한국어 본문은 ${limit}자까지 쓸 수 있습니다.`);
          text = await this.options.composeAnswer(persona, written);
        } finally {
          this.composing = false;
        }
        this.assert(context);
        if (!validDailyText(text))
          fail('daily_generation', '바꾼 답글의 형식을 확인하지 못했습니다. 다시 시도하세요.');
        return add(context, text, written);
      });
    } finally {
      this.composing = false;
    }
  }

  /** The stored answer of one post that an edit, delete, send or cancel names. */
  private static answerInput(input: unknown, more: string[] = []) {
    return isObject(input) &&
      exactKeys(input, ['postId', 'answerId', ...more]) &&
      uuid(input.postId) &&
      uuid(input.answerId)
      ? { postId: input.postId, answerId: input.answerId }
      : null;
  }
  private static draft(partition: DailyPartition, postId: string, answerId: string) {
    const answer = (partition.answers ?? []).find(
      (item) => item.id === answerId && item.postId === postId,
    );
    if (!answer)
      return fail('daily_answer', '답글을 찾을 수 없습니다. 댓글 창을 다시 열어 주세요.');
    if (answer.send) fail('daily_answer_sent', '초안만 수정하거나 삭제할 수 있습니다.');
    return answer;
  }

  saveAnswer(input: unknown): Promise<DailyRepliesResult> {
    const names = DailyController.answerInput(input, ['text']);
    const text = isObject(input) && typeof input.text === 'string' ? input.text.trim() : null;
    if (!names || text === null) return this.withThread(null, invalid);
    const { postId, answerId } = names;
    return this.withThread(
      postId,
      async (context) => {
        // Nothing is edited while ChatGPT writes; the window does not open the editor either.
        if (this.generating) fail('daily_busy', '글 생성이 끝난 뒤 수정하세요.');
        if (!validDailyText(text)) fail('daily_text', '본문은 1~500자로 작성하세요.');
        return this.options.store.update(this.scope(context), (partition) => {
          const answer = DailyController.draft(partition, postId, answerId);
          // The Korean it was written from described the old text.
          if (answer.text !== text) answer.translation = null;
          answer.text = text;
          return partition;
        });
      },
      true,
    );
  }

  deleteAnswer(input: unknown): Promise<DailyRepliesResult> {
    const names = DailyController.answerInput(input);
    if (!names) return this.withThread(null, invalid);
    const { postId, answerId } = names;
    return this.withThread(
      postId,
      (context) =>
        this.options.store.update(this.scope(context), (partition) => {
          DailyController.draft(partition, postId, answerId);
          partition.answers = partition.answers!.filter((answer) => answer.id !== answerId);
          return partition;
        }),
      true,
    );
  }

  /**
   * Sends answers of one post to the phone one at a time, in the order they were written: drafts,
   * or an answer whose send was not confirmed, repeated under the same id. Each send is written
   * down before its call; the first one that fails stops the rest.
   */
  sendAnswers(input: unknown): Promise<DailyRepliesResult> {
    if (
      !isObject(input) ||
      !exactKeys(input, ['postId', 'answerIds']) ||
      !uuid(input.postId) ||
      !Array.isArray(input.answerIds) ||
      !input.answerIds.length ||
      !input.answerIds.every(uuid) ||
      new Set(input.answerIds).size !== input.answerIds.length
    )
      return this.withThread(null, invalid);
    const postId = input.postId;
    const ids = input.answerIds as string[];
    return this.withThread(
      postId,
      async (context) => {
        const scope = this.scope(context);
        const before = await this.options.store.read(scope);
        const chosen = (before.answers ?? [])
          .filter((answer) => answer.postId === postId && ids.includes(answer.id))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (chosen.length !== ids.length)
          fail('daily_answer', '답글을 찾을 수 없습니다. 댓글 창을 다시 열어 주세요.');
        const change = (answerId: string, edit: (answer: StoredDailyAnswer) => void) => {
          this.assert(context);
          return this.options.store.update(scope, (partition) => {
            const answer = partition.answers?.find((item) => item.id === answerId);
            if (answer) edit(answer);
          });
        };
        for (const answer of chosen) {
          if (!answer.send)
            await change(answer.id, (stored) => {
              if (stored.send || stored.text !== answer.text)
                fail('daily_answer_changed', '보내는 중 답글이 변경되었습니다. 다시 확인하세요.');
              stored.send = { confirmed: false };
            });
          let response: unknown;
          try {
            this.assert(context);
            response = await this.options.client.replyRequest(
              context,
              'answer',
              answer.publicationId,
              { id: answer.id, replyThreadsId: answer.replyThreadsId, text: answer.text },
            );
          } catch (error) {
            if (refusedAnswer(error))
              await change(answer.id, (stored) => {
                if (stored.send && !stored.send.confirmed) stored.send = null;
              });
            throw error;
          }
          this.assert(context);
          const saved = serverAnswer(isObject(response) ? response.answer : null);
          if (
            !saved ||
            saved.id !== answer.id ||
            saved.replyThreadsId !== answer.replyThreadsId ||
            saved.text !== answer.text
          )
            fail('INVALID_RESPONSE', '보낸 답글과 서버에 저장된 답글이 다릅니다.');
          await change(answer.id, (stored) => {
            if (stored.send) stored.send.confirmed = true;
          });
        }
        return this.readAfterWork(context, postId);
      },
      true,
    );
  }

  /**
   * Takes an answer back from the phone (2026-11-21). One the server cancelled becomes a draft again
   * under a new id; one it never received becomes a draft under its own. An answer the phone tried
   * already is left to the phone, and the window then shows it as it is.
   */
  cancelAnswer(input: unknown): Promise<DailyRepliesResult> {
    const names = DailyController.answerInput(input);
    if (!names) return this.withThread(null, invalid);
    const { postId, answerId } = names;
    return this.withThread(
      postId,
      async (context) => {
        const scope = this.scope(context);
        const before = await this.options.store.read(scope);
        const mine = (before.answers ?? []).find(
          (answer) => answer.id === answerId && answer.postId === postId && answer.send,
        );
        const theirs = this.read(context, postId)?.answers.find(
          (answer) => answer.id === answerId && unfinished(answer.status),
        );
        if (!mine && !theirs) fail('daily_answer', '취소할 답글을 찾을 수 없습니다.');
        /** The server answered that it cancelled the id; false when it never received it. */
        let cancelled = false;
        try {
          this.assert(context);
          const response = await this.options.client.replyRequest(context, 'cancel', answerId);
          this.assert(context);
          const answer = serverAnswer(isObject(response) ? response.answer : null);
          if (answer?.id !== answerId || answer.status !== 'cancelled')
            fail('INVALID_RESPONSE', '취소 결과를 확인하지 못했습니다.');
          cancelled = true;
        } catch (error) {
          this.assert(context);
          // The server never recorded this send of this PC; nothing there can be posted.
          const neverReceived =
            mine && error instanceof ServiceApiError && error.code === 'NOT_FOUND';
          if (!neverReceived) {
            if (error instanceof ServiceApiError && error.code === 'ANSWER_NOT_CANCELLABLE')
              await this.readAfterWork(context, postId);
            throw error;
          }
        }
        if (mine)
          await this.options.store.update(scope, (partition) => {
            const answer = partition.answers?.find((item) => item.id === answerId);
            if (!answer?.send) return;
            // Only an id the server cancelled is spent. One it never received stays: a first
            // request that arrives late is then the same answer, never a second one.
            if (cancelled) DailyController.reopen(answer);
            else answer.send = null;
          });
        return this.readAfterWork(context, postId);
      },
      true,
    );
  }
}
