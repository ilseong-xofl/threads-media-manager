/** Main → renderer: what AI is doing (`AiWorkEvent`). */
export const AI_WORK_CHANGED = 'tmm:ai-work:changed';
/** The problem code of work staff cancelled or closed; nothing is told about it. */
export const AI_CANCELLED = 'ai_cancelled';

export type AiWorkKind = 'text' | 'image';
/** Used more than this much of the 5-hour limit (%), the API takes over (2026-12-08). */
export const AI_LIMITS: Record<AiWorkKind, number> = { text: 80, image: 50 };

export type AiWorkName =
  '글 생성' | '캡션 생성' | '댓글 생성' | '번역' | '이미지 생성' | '포즈 변경';
/** How the end of each work is told; `failed` goes on as a sentence or stands as a title. */
export const AI_WORK_ENDS: Record<AiWorkName, { done: string; failed: string }> = {
  '글 생성': { done: '글을 만들었습니다.', failed: '글을 만들지 못했습니다' },
  '캡션 생성': { done: '캡션을 만들었습니다.', failed: '캡션을 만들지 못했습니다' },
  '댓글 생성': { done: '댓글을 만들었습니다.', failed: '댓글을 만들지 못했습니다' },
  번역: { done: '번역했습니다.', failed: '번역하지 못했습니다' },
  '이미지 생성': { done: '이미지를 만들었습니다.', failed: '이미지를 만들지 못했습니다' },
  '포즈 변경': { done: '포즈를 바꿨습니다.', failed: '포즈를 바꾸지 못했습니다' },
};

/** Why the API is used: a limit that was read, one ChatGPT told of, or staff asked for it. */
export type AiApiReason = 'five-hour' | 'week' | 'limit' | 'asked';
export type AiWorkStep =
  /** Preparing, or reading the limits. */
  | { name: 'checking' }
  /** `used` is the share of the 5-hour limit (%), null when it is not known. */
  | { name: 'subscription'; used: number | null }
  | { name: 'api'; used: number | null; reason: AiApiReason }
  /** Waiting for staff: to sign in to ChatGPT, or to choose how to go on. */
  | { name: 'login' }
  | { name: 'failed'; message: string };
export interface AiWorkView {
  kind: AiWorkKind;
  name: AiWorkName;
  /** Which one of several is made, such as `1/2`. */
  part?: string;
  step: AiWorkStep;
}
export interface AiWorkEvent {
  /** Null once the work is over. */
  work: AiWorkView | null;
  /** Told once: the work is done, and how much of the 5-hour limit is left. */
  notice?: string;
}
/** `cancel` stops the work; the others answer a step that waits for staff. */
export type AiWorkAnswer = 'cancel' | 'close' | 'api' | 'retry';
export interface AiWorkMethods {
  answerAiWork(answer: AiWorkAnswer): Promise<void>;
  /** Also tells a new listener about work already under way. */
  onAiWork(listener: (event: AiWorkEvent) => void): () => void;
}
