import { setTimeout } from 'node:timers/promises';
import {
  AI_CANCELLED,
  AI_WORK_ENDS,
  type AiApiReason,
  type AiWorkAnswer,
  type AiWorkEvent,
  type AiWorkKind,
  type AiWorkName,
  type AiWorkStep,
} from '../shared/ai-work';
import type { CodexConnection, CodexExecution } from './codex-connection';
import { codexOver, codexUse, type CodexUse } from './codex-limits';
import { ViewError } from './collection';
import { ServiceApiError } from './service-api';

/** The two ways to make one thing: with the employee's ChatGPT, or with the server's OpenAI key. */
export interface AiWays<T> {
  subscription(execution: CodexExecution): Promise<T>;
  api(): Promise<T>;
}
export interface AiJob {
  /** Aborted when the work is cancelled. */
  readonly signal: AbortSignal;
  /** Makes one thing, with the way chosen anew for every try. `part` is its place, such as `1/2`. */
  make<T>(ways: AiWays<T>, part?: string): Promise<T>;
}
export interface AiWorkOptions {
  connection: Pick<CodexConnection, 'execution'>;
  /** What `account/rateLimits/read` answers; null when it cannot be read (`readCodexLimits`). */
  limits(execution: CodexExecution, signal: AbortSignal): Promise<unknown>;
  onChange(event: AiWorkEvent): void;
  now?: () => number;
}

const ANSWERS: unknown[] = ['close', 'api', 'retry'] satisfies AiWorkAnswer[];
const cancelled = () => new ViewError(AI_CANCELLED, 'AI 작업을 취소했습니다.');
const codeOf = (error: unknown) => (error instanceof ViewError ? error.code : '');

/** Why ChatGPT did not do it, as the window that asks how to go on says it. */
function failure(error: unknown): string {
  const code = codeOf(error);
  if (code === 'caption_timeout') return 'ChatGPT가 너무 오래 걸려 멈췄습니다.';
  if (code === 'chatgpt_busy') return 'ChatGPT 로그인이나 로그아웃이 아직 끝나지 않았습니다.';
  if (code === 'codex_unsupported')
    return '지금 앱에서는 ChatGPT를 쓸 수 없습니다. 앱을 업데이트해 주세요.';
  // Problems of the connection, of the photos that go along and of the answer are worded for staff.
  return /^(?:codex_missing|codex_permission|image_photos|INVALID_RESPONSE|chatgpt_\w+|(?:caption|comment)_response|daily_generation)$/.test(
    code,
  )
    ? (error as ViewError).message
    : 'ChatGPT에서 응답을 받지 못했습니다.';
}

/**
 * The one work AI does at a time for the daily board and the collection (2026-12-08,
 * `docs/ai-usage.md`). It decides between the employee's ChatGPT and the API, and waits for staff
 * when ChatGPT failed.
 */
export class AiWork {
  private pending: Promise<unknown> | null = null;
  private abort = new AbortController();
  /** Answers the step that waits for staff. */
  private waiting: ((answer: AiWorkAnswer) => void) | null = null;
  /** The read of what is left after a work, and what stops it. */
  private telling: { done: Promise<void>; abort: AbortController } | null = null;
  private closing = false;
  /** ChatGPT is used, so its login must not change. */
  subscribing = false;

  constructor(private readonly options: AiWorkOptions) {}

  get active(): boolean {
    return this.pending !== null || this.telling !== null;
  }

  /** Runs `action` as the one work, from its preparation on. */
  start<T>(kind: AiWorkKind, name: AiWorkName, action: (job: AiJob) => Promise<T>): Promise<T> {
    if (this.pending || this.closing)
      return Promise.reject(new ViewError('ai_busy', '진행 중인 AI 작업이 끝난 뒤 시도해 주세요.'));
    this.telling?.abort.abort();
    this.abort = new AbortController();
    const { signal } = this.abort;
    let execution: CodexExecution | undefined;
    const job: AiJob = {
      signal,
      make: async (ways, part) => {
        const show = (step: AiWorkStep) =>
          this.options.onChange({ work: { kind, name, ...(part ? { part } : {}), step } });
        return this.make(kind, ways, show, signal, (used) => {
          execution = used;
        });
      },
    };
    this.options.onChange({ work: { kind, name, step: { name: 'checking' } } });
    const pending = (async () => {
      try {
        // A throw before the first await must not skip the assignment below.
        return await (async () => action(job))();
      } catch (error) {
        throw signal.aborted ? cancelled() : error;
      } finally {
        this.pending = null;
        this.options.onChange({ work: null });
      }
    })();
    this.pending = pending;
    pending.then(
      () => {
        if (!signal.aborted) this.tell(name, execution);
      },
      () => {},
    );
    return pending;
  }

  private async make<T>(
    kind: AiWorkKind,
    ways: AiWays<T>,
    show: (step: AiWorkStep) => void,
    signal: AbortSignal,
    connected: (execution: CodexExecution) => void,
  ): Promise<T> {
    const proceed = () => {
      if (signal.aborted) throw cancelled();
    };
    let use: CodexUse = { fiveHour: null, weekFull: false };
    let reason: AiApiReason | null = null;
    while (!reason) {
      proceed();
      show({ name: 'checking' });
      let execution: CodexExecution | undefined;
      this.subscribing = true;
      try {
        execution = await this.options.connection.execution();
        connected(execution);
        use = await this.use(execution, signal);
        proceed();
        reason = codexOver(kind, use);
        if (reason) break;
        show({ name: 'subscription', used: use.fiveHour });
        const made = await ways.subscription(execution);
        proceed();
        return made;
      } catch (error) {
        proceed();
        // The service's own answers and a refusal are told as they are: the API changes neither.
        if (error instanceof ServiceApiError || codeOf(error) === 'IMAGE_REFUSED') throw error;
        if (codeOf(error) !== 'codex_login') {
          // The run itself may have met a limit, however the CLI put it.
          if (execution) use = await this.use(execution, signal);
          proceed();
          if (codeOf(error) === 'codex_limit') reason = codexOver(kind, use) ?? 'limit';
          else if (use.weekFull || (use.fiveHour ?? 0) >= 100) reason = codexOver(kind, use);
          if (reason) break;
        }
        this.subscribing = false;
        const answer = await this.ask(
          show,
          codeOf(error) === 'codex_login'
            ? { name: 'login' }
            : { name: 'failed', message: failure(error) },
          signal,
        );
        if (answer === 'close') throw cancelled();
        if (answer === 'api') reason = 'asked';
      } finally {
        this.subscribing = false;
      }
    }
    show({ name: 'api', used: use.fiveHour, reason });
    const made = await ways.api();
    proceed();
    return made;
  }
  private async use(execution: CodexExecution, signal: AbortSignal): Promise<CodexUse> {
    const raw = await this.options.limits(execution, signal);
    return codexUse(raw, (this.options.now ?? Date.now)());
  }
  /** Waits for staff; a cancel closes the window too. */
  private async ask(
    show: (step: AiWorkStep) => void,
    step: Extract<AiWorkStep, { name: 'login' | 'failed' }>,
    signal: AbortSignal,
  ): Promise<AiWorkAnswer> {
    const close = () => this.waiting?.('close');
    signal.addEventListener('abort', close);
    try {
      return await new Promise<AiWorkAnswer>((resolve) => {
        this.waiting = (answer) => {
          // There is nothing to try again before the login.
          if (step.name === 'failed' || answer === 'close') resolve(answer);
        };
        show(step);
      });
    } finally {
      this.waiting = null;
      signal.removeEventListener('abort', close);
    }
  }
  /** Tells that a work is done and how much is left; the next work or the app closing drops it. */
  private tell(name: AiWorkName, execution: CodexExecution | undefined): void {
    if (this.closing || this.pending) return;
    const abort = new AbortController();
    const done = (async () => {
      const left = execution ? (await this.use(execution, abort.signal)).fiveHour : null;
      if (abort.signal.aborted) return;
      const rest =
        left === null ? '' : ` 5시간 한도가 ${Math.max(0, 100 - Math.round(left))}% 남았습니다.`;
      this.options.onChange({ work: null, notice: `${AI_WORK_ENDS[name].done}${rest}` });
    })().finally(() => {
      if (this.telling === telling) this.telling = null;
    });
    const telling = { done, abort };
    this.telling = telling;
  }

  /** What staff pressed on the layer. */
  answer(value: unknown): void {
    if (value === 'cancel') this.cancel();
    else if (ANSWERS.includes(value)) this.waiting?.(value as AiWorkAnswer);
    else throw new Error('Invalid AI work answer');
  }
  cancel(): void {
    this.abort.abort();
    this.telling?.abort.abort();
  }
  async cancelAndWait(): Promise<void> {
    this.cancel();
    await Promise.allSettled([this.pending, this.telling?.done]);
  }
  /** Also waits for `asking`, which may be about to start a work or still be ending one. */
  async cancelAll(asking: () => boolean): Promise<void> {
    await this.cancelAndWait();
    while (asking()) {
      await setTimeout(20);
      await this.cancelAndWait();
    }
  }
  async shutdown(): Promise<void> {
    this.closing = true;
    await this.cancelAndWait();
  }
}
