import type { CaptionLanguage, Problem } from './contracts';

export const DAILY_NAME_LIMIT = 40;
export const DAILY_DESCRIPTION_LIMIT = 2000;
/** Threads text limit, counted in code points like the existing publication checks. */
export const DAILY_TEXT_LIMIT = 500;
/**
 * How long a Korean draft may be when it is written into the persona's language (2026-11-18).
 * English comes out about twice as long; past 200 characters the result was squeezed into terse
 * fragments to stay within a post. Japanese comes out shorter than the Korean.
 */
export const DAILY_KOREAN_DRAFT_LIMIT: Record<CaptionLanguage, number> = {
  ko: DAILY_TEXT_LIMIT,
  ja: DAILY_TEXT_LIMIT,
  en: 200,
};
export const DAILY_TRANSLATION_LIMIT = 1000;
/** Threads limits a topic (`topic_tag`) to 50 characters (2026-11-23). */
export const DAILY_TOPIC_LIMIT = 50;
/** Threads takes at most 20 images and videos in one post (2026-11-24). */
export const DAILY_MEDIA_LIMIT = 20;

/**
 * One image or video attached to a daily post (2026-11-24). The file is a copy kept in the work
 * folder, like the collection's own posts.
 */
export interface DailyMedia {
  /** 32 lowercase hex characters chosen by this PC. */
  id: string;
  kind: 'image' | 'video';
  /** The original file name, shown under the thumbnail. */
  name: string;
  /** `threads-daily://file/<id>`; null while the file cannot be found (no or another work folder). */
  url: string | null;
}

/** How far the attachments of a post being sent have been uploaded. */
export interface DailyUpload {
  postId: string;
  /** Files uploaded so far. */
  done: number;
  total: number;
}

/**
 * How a persona's posts are made by AI (2026-11-27): written text, or images (phase 2). Both modes
 * share one list of posts and the same 수동 등록.
 */
export type DailyMode = 'text' | 'image';

/** One fictional author. It is bound to exactly one managed Threads account. */
export interface DailyPersona {
  id: string;
  name: string;
  /** Server id of the managed Threads account (`ManagedThreadsAccount.id`). */
  accountId: string;
  language: CaptionLanguage;
  description: string;
  createdAt: string;
  /**
   * The persona's mode on this PC (2026-11-27); absent means text. Never sent to the server, so a
   * new PC starts in text. A file may hold a value a later version wrote: read it with `dailyMode`.
   */
  mode?: DailyMode;
  /**
   * `false` while the server does not hold the persona: its images cannot be made then
   * (2026-12-07). The view leaves it out for every other persona.
   */
  synced?: boolean;
}

/** A persona's mode; anything but `image` is text. */
export const dailyMode = (persona: { mode?: unknown }): DailyMode =>
  persona.mode === 'image' ? 'image' : 'text';

export type DailyPostState = 'draft' | 'waiting' | 'published';
/**
 * What a post is for (2026-11-30). `daily`: AI answers its replies on the phone. `ad`: its replies
 * are only fetched; staff answer them on this PC. `image` (2026-12-07): made in the image window,
 * its replies as with `ad`. The server keeps the same name.
 */
export type DailyPostKind = 'daily' | 'ad' | 'image';
export const DAILY_POST_KINDS: readonly DailyPostKind[] = ['daily', 'ad', 'image'];
/**
 * Why a sent post is still waiting. `unconfirmed`: the server has no record of the send yet.
 * `check_phone`: the phone sent it and got no answer. `failed`: Meta refused it.
 * `expired`: the seven-day deadline passed.
 */
export type DailyWaitingNote = 'unconfirmed' | 'check_phone' | 'failed' | 'expired';

export interface DailyPost {
  id: string;
  personaId: string;
  text: string;
  /** What a post written in another language says, in Korean. Shown on this PC only, never sent. */
  translation: string | null;
  /** The Threads topic sent with the post (2026-11-23), without its `#`; null for none. */
  topic: string | null;
  /**
   * A draft written before kinds existed shows as `daily` (it goes out as one). Null for a post
   * sent without a kind: it is not an auto-reply target, so its card shows no kind (2026-12-01).
   */
  postKind: DailyPostKind | null;
  /**
   * Images and videos in posting order (2026-11-24); empty for a text post. With at least one the
   * text may be empty.
   */
  media: DailyMedia[];
  createdAt: string;
  state: DailyPostState;
  /** Waiting posts only. null means the phone has not started it. */
  note: DailyWaitingNote | null;
  /** Waiting posts only. The phone already tried, so cancelling must warn first. */
  started: boolean;
  /** When the server accepted the send; null for drafts and unconfirmed sends. */
  sentAt: string | null;
  /** Published posts whose replies the phone has fetched (2026-11-21); null otherwise. */
  replies: DailyReplySummary | null;
  /** Published posts only: the phone's latest auto-reply run of the post (2026-12-01), if any. */
  autoRun: DailyAutoRun | null;
}

/**
 * One run of the phone's daily auto replies for a post (2026-12-01), as the server keeps it.
 * `answer`: AI answers were asked for. `fetch`: the replies were only fetched (an ad post, or auto
 * replies off). `reserved`: not finished yet.
 */
export interface DailyAutoRun {
  /** The Korean date of the run, `YYYY-MM-DD`. */
  runDate: string;
  kind: 'answer' | 'fetch';
  status: 'reserved' | 'answered' | 'failed' | 'done';
  /** Other people's direct replies when the run began; null for a fetch. */
  replyCount: number | null;
  /** How many answers the post was to have; null for a fetch. */
  target: number | null;
  /** The answers this run wrote, and how many of them are on Threads. */
  answers: number;
  posted: number;
  /** Why it failed, or why it wrote none, as the server's code; null otherwise. */
  reason: string | null;
  /** Meta's error code of a failed fetch, when the phone reported one. */
  errorCode: number | null;
}

/** The server's summary of the replies of one published post. */
export interface DailyReplySummary {
  fetchedAt: string;
  /** Replies by other people; the account's own replies are not counted. */
  count: number;
  /** How many of them came since the replies window of this post was last opened on this PC. */
  fresh: number;
  /** The persona's answers the phone still has to post (2026-11-21), by the server's state. */
  answers: { queued: number; failed: number; unknown: number };
}

/** One reply to a published post, as the server keeps it. No copy is stored on this PC. */
export interface DailyReply {
  threadsId: string;
  /** The post or reply this one answers; the post itself for a reply made to the post. */
  parentThreadsId: string;
  username: string;
  /** May be empty for a reply that is only an image or a video. */
  text: string;
  /** What the reply says in Korean, kept on this PC for the text it was written for. */
  translation: string | null;
  /** Meta's media_type as it came. */
  mediaType: string;
  /** The reply can be opened on Threads. */
  hasLink: boolean;
  /** Written by the persona's own account. */
  ownedByMe: boolean;
  postedAt: string;
  /**
   * An answer the phone reported posted, shown from the answer until a fetch stores the reply
   * (2026-11-21). Its username is not known here; `threadsId` is the answer id while it has none.
   */
  fromAnswer?: true;
  /** One of the phone's AI answers (2026-12-01), also once a fetch stored it as a reply. */
  auto?: true;
  /** Written after the fetch last looked at on this PC; kept while the window stays open. */
  fresh?: true;
}

/**
 * Where one answer to a reply stands (2026-11-21). `draft`: only on this PC. `unconfirmed`: sent
 * but the server's answer was lost. `queued`: waiting on the phone. `failed`: Meta refused it.
 * `unknown`: the phone does not know whether it reached Threads.
 */
export type DailyAnswerState = 'draft' | 'unconfirmed' | 'queued' | 'failed' | 'unknown';

/** The persona's answer to one reply. Once it is on Threads it is shown as a reply instead. */
export interface DailyAnswer {
  id: string;
  replyThreadsId: string;
  text: string;
  /** The Korean it was written from, for a persona of another language. */
  translation: string | null;
  state: DailyAnswerState;
  /** Meta's error code of a failed answer, when the phone reported one. */
  errorCode: number | null;
  /** Drafts only: an earlier send of this draft was cancelled but reached Threads anyway. */
  postedBefore: boolean;
  /** Written by AI for the phone to post (2026-12-01), not by staff. */
  auto?: true;
}

/** The replies of one published post, newest first as the server sends them. */
export interface DailyReplyThread {
  postId: string;
  fetchedAt: string | null;
  rootThreadsId: string | null;
  replies: DailyReply[];
  /** The answers not yet on Threads in the order they were written; an AI one may sit beside a draft. */
  answers: DailyAnswer[];
}

/** One written post as the generator returns it. */
export interface DailyDraft {
  text: string;
  translation: string | null;
}

export interface DailyView {
  personas: DailyPersona[];
  posts: DailyPost[];
  /** The persona whose posts are being generated right now, if any. */
  generatingPersonaId: string | null;
  /** The post whose Korean rendering is being written right now, if any. */
  translatingPostId: string | null;
  /** The post whose replies are being written in Korean right now, if any. */
  translatingRepliesPostId: string | null;
  /**
   * Personas the server is not known to hold (2026-11-18): the phone shows a persona only when
   * the server has it. Counts this PC's personas the last sync could not confirm or upload, and
   * server personas it could not take in because their account is used by another one here.
   */
  unsyncedPersonas: number;
  /** Attachments are kept in the work folder, so they can be added only while one is set. */
  mediaReady: boolean;
}

export interface DailyResult {
  status: 'ok' | 'error';
  view: DailyView;
  problem: Problem | null;
}

export interface DailyRepliesResult extends DailyResult {
  /** The replies that were read; null when the call failed. */
  thread: DailyReplyThread | null;
}

export interface DailyReplyLinkInput {
  postId: string;
  threadsId: string;
}
export interface DailyLinkResult {
  status: 'ok' | 'error';
  problem: Problem | null;
}

export interface SaveDailyPersonaInput {
  /** Omitted when creating. */
  personaId?: string;
  name: string;
  accountId: string;
  language: CaptionLanguage;
  description: string;
}
export interface DailyPersonaInput {
  personaId: string;
}
/** The mode badge was pressed (2026-11-27). */
export interface SetDailyModeInput {
  personaId: string;
  mode: DailyMode;
}
export interface DailyPostInput {
  postId: string;
}
/** [전체 번역] of a post's replies, or with `threadsId` the one reply its own button names. */
export interface TranslateDailyRepliesInput {
  postId: string;
  threadsId?: string;
}
/** `madeWithAi` has Threads mark the post as AI info (2026-12-07); only a post with attachments. */
export interface SendDailyPostInput extends DailyPostInput {
  madeWithAi?: true;
}
/** [캡션 만들기] (2026-12-07) for a draft, from the images its window shows, saved or not yet. */
export interface WriteDailyCaptionInput extends DailyPostInput {
  media: string[];
  /** The dialog's selection, when files were added in it. */
  selectionId?: string;
}
export interface DailyCaptionResult extends DailyResult {
  caption?: DailyDraft;
}
/** How many of a post's images a caption is written from. */
export const DAILY_CAPTION_IMAGES = 4;
export interface SaveDailyPostInput {
  postId: string;
  text: string;
  /** What `text` says in Korean, when ChatGPT wrote both as a caption. */
  translation?: string;
  /** As typed; a leading `#` is dropped and an empty one removes the topic. Omitted keeps it. */
  topic?: string;
  /** Omitted keeps it. */
  postKind?: DailyPostKind;
  /**
   * The attachments in posting order: ids the post already has and ids added in this dialog
   * (2026-11-24). Omitted keeps them as they are.
   */
  media?: string[];
  /** The dialog's selection, when files were added in it. */
  selectionId?: string;
}
export interface AddDailyPostInput {
  personaId: string;
  text: string;
  /** The text is a Korean draft to be written in the persona's language first. */
  fromKorean: boolean;
  /** As typed, like `SaveDailyPostInput.topic`; omitted or empty for a post without a topic. */
  topic?: string;
  /** Omitted makes a `daily` post. */
  postKind?: DailyPostKind;
  /** The attachments in posting order, all added in this dialog (2026-11-24). */
  media?: string[];
  /** The dialog's selection, when files were added in it. */
  selectionId?: string;
}
/** Adding images and videos to the attachments of an open post dialog (2026-11-24). */
export interface PickDailyMediaInput {
  /** The dialog's selection; omitted until the dialog's first files. */
  selectionId?: string;
  /** How many more files the dialog may take: the limit minus what it shows. */
  room: number;
}
export interface DailyMediaResult {
  /** `cancelled`: the file picker was closed without choosing. */
  status: 'ok' | 'cancelled' | 'error';
  /** The selection the files went into; null when nothing was added. */
  selectionId: string | null;
  /** The added files, in the order they were chosen. Empty unless `ok`. */
  media: DailyMedia[];
  problem: Problem | null;
}
export interface DiscardDailyMediaInput {
  selectionId: string;
}
export interface AddDailyAnswerInput {
  postId: string;
  replyThreadsId: string;
  text: string;
  /** The text is a Korean draft to be written in the persona's language first. */
  fromKorean: boolean;
}
export interface SaveDailyAnswerInput {
  postId: string;
  answerId: string;
  text: string;
}
export interface DailyAnswerInput {
  postId: string;
  answerId: string;
}
export interface SendDailyAnswersInput {
  postId: string;
  /** Drafts, or one answer whose send was not confirmed; sent one by one in the order written. */
  answerIds: string[];
}
export interface CancelDailySendInput {
  postId: string;
  /** Required when the phone already tried (`DailyPost.started`); the user confirmed the warning. */
  abandon?: true;
}

export interface DailyMethods {
  /** Reads local data and refreshes the server state of sent posts. */
  getDaily(): Promise<DailyResult>;
  saveDailyPersona(input: SaveDailyPersonaInput): Promise<DailyResult>;
  deleteDailyPersona(input: DailyPersonaInput): Promise<DailyResult>;
  /** Keeps the persona's mode in this PC's file only; refused while its posts are generated. */
  setDailyPersonaMode(input: SetDailyModeInput): Promise<DailyResult>;
  /** Adds three drafts written for the persona. */
  generateDailyPosts(input: DailyPersonaInput): Promise<DailyResult>;
  /** Adds one draft the user wrote: as written, or from Korean into the persona's language. */
  addDailyPost(input: AddDailyPostInput): Promise<DailyResult>;
  saveDailyPost(input: SaveDailyPostInput): Promise<DailyResult>;
  /** Writes what a post in another language says in Korean, for a post that has no rendering. */
  translateDailyPost(input: DailyPostInput): Promise<DailyResult>;
  writeDailyCaption(input: WriteDailyCaptionInput): Promise<DailyCaptionResult>;
  deleteDailyPost(input: DailyPostInput): Promise<DailyResult>;
  /** Sends a draft to the phone, or repeats an unconfirmed send unchanged. */
  sendDailyPost(input: SendDailyPostInput): Promise<DailyResult>;
  /** Takes a sent post back to a draft. */
  cancelDailySend(input: CancelDailySendInput): Promise<DailyResult>;
  /** Reads the replies of one published post from the server. */
  getDailyReplies(input: DailyPostInput): Promise<DailyRepliesResult>;
  /** Writes in Korean the replies of one post that have no rendering yet, as many as fit at once. */
  translateDailyReplies(input: TranslateDailyRepliesInput): Promise<DailyRepliesResult>;
  /** Opens one reply of the replies last read on Threads, in the browser. */
  openDailyReplyLink(input: DailyReplyLinkInput): Promise<DailyLinkResult>;
  /** Adds an answer draft to one reply: as written, or from Korean into the persona's language. */
  addDailyAnswer(input: AddDailyAnswerInput): Promise<DailyRepliesResult>;
  saveDailyAnswer(input: SaveDailyAnswerInput): Promise<DailyRepliesResult>;
  deleteDailyAnswer(input: DailyAnswerInput): Promise<DailyRepliesResult>;
  /** Sends answers of one post to the phone one by one, stopping at the first that fails. */
  sendDailyAnswers(input: SendDailyAnswersInput): Promise<DailyRepliesResult>;
  /** Takes an answer back from the phone; one of this PC becomes a draft again. */
  cancelDailyAnswer(input: DailyAnswerInput): Promise<DailyRepliesResult>;
  /** Opens the file picker and copies the chosen images and videos into the dialog's selection. */
  pickDailyMedia(input: PickDailyMediaInput): Promise<DailyMediaResult>;
  /** Copies dropped files into the dialog's selection; the preload reads their native paths. */
  addDailyMedia(input: PickDailyMediaInput & { files: File[] }): Promise<DailyMediaResult>;
  /** Drops what a dialog added when it closes without saving. */
  discardDailyMedia(input: DiscardDailyMediaInput): Promise<void>;
  /** Upload progress of the post being sent; null when the upload ends. Returns the unsubscribe. */
  onDailyUpload(listener: (upload: DailyUpload | null) => void): () => void;
}

export const dailyTextLength = (text: string) => [...text].length;

/** The topic to keep for what was typed: without spaces around it or a leading `#`. */
export const dailyTopicValue = (input: string) => input.trim().replace(/^#+/, '').trim();

/** Why Threads would not take a topic (2026-11-23), or null. Expects a `dailyTopicValue`. */
export function dailyTopicProblem(topic: string): string | null {
  if (dailyTextLength(topic) > DAILY_TOPIC_LIMIT)
    return `토픽은 ${DAILY_TOPIC_LIMIT}자 이내로 작성하세요.`;
  if (/[.&]/.test(topic)) return '토픽에는 마침표(.)와 &를 쓸 수 없습니다.';
  if (/\p{Cc}/u.test(topic)) return '토픽에는 줄바꿈이나 탭을 쓸 수 없습니다.';
  return null;
}
