import { describe, expect, it, vi } from 'vitest';
import { AI_CANCELLED, type AiWorkEvent, type AiWorkKind } from '../shared/ai-work';
import { AiWork, type AiWays } from './ai-work';
import type { CodexExecution } from './codex-connection';
import { codexOver, codexUse } from './codex-limits';
import { ViewError } from './collection';
import { ServiceApiError } from './service-api';

const NOW = Date.UTC(2026, 11, 8, 3);
const FIVE_HOURS = 300;
const WEEK = 10_080;
const window = (windowDurationMins: number, usedPercent: number, seconds = 600) => ({
  windowDurationMins,
  usedPercent,
  resetsAt: NOW / 1000 + seconds,
});
const limits = (primary: object | null, secondary: object | null = null) => ({
  rateLimits: { primary, secondary },
});

function setup() {
  const events: AiWorkEvent[] = [];
  /** What the limits say, read after read; the last one stays. */
  const reads: unknown[] = [limits(window(FIVE_HOURS, 30), window(WEEK, 10))];
  const execution = vi.fn(async (): Promise<CodexExecution> => ({
    command: 'codex',
    args: [],
    env: {},
  }));
  const read = vi.fn(async () => (reads.length > 1 ? reads.shift() : reads[0]));
  const work = new AiWork({
    connection: { execution },
    limits: read,
    onChange: (event) => events.push(event),
    now: () => NOW,
  });
  const ways = {
    subscription: vi.fn<AiWays<string>['subscription']>(async () => 'subscription'),
    api: vi.fn<AiWays<string>['api']>(async () => 'api'),
  };
  const make = (kind: AiWorkKind = 'image') =>
    work.start(kind, kind === 'image' ? '이미지 생성' : '글 생성', (job) => job.make(ways));
  const step = () => events.at(-1)?.work?.step;
  const asked = (name: 'login' | 'failed') =>
    vi.waitFor(() => expect(step()).toMatchObject({ name }));
  const notices = () => events.flatMap(({ notice }) => notice ?? []);
  return { work, ways, make, events, reads, read, execution, step, asked, notices };
}
const broken = () => new ViewError('caption_generation', '/private/path');

describe('the limits', () => {
  const over = (raw: unknown, kind: AiWorkKind = 'image') => codexOver(kind, codexUse(raw, NOW));

  it('uses the API once more than the share of the 5-hour limit is used', () => {
    expect(over(limits(window(FIVE_HOURS, 50)))).toBeNull();
    expect(over(limits(window(FIVE_HOURS, 51)))).toBe('five-hour');
    expect(over(limits(window(FIVE_HOURS, 80)), 'text')).toBeNull();
    expect(over(limits(window(FIVE_HOURS, 81)), 'text')).toBe('five-hour');
  });

  it('tells the limits apart by their length, and counts a longer one only once it is used up', () => {
    // Pro has the weekly limit first and no other.
    expect(codexUse(limits(window(WEEK, 99)), NOW)).toEqual({ fiveHour: null, weekFull: false });
    expect(over(limits(window(WEEK, 99)))).toBeNull();
    expect(over(limits(window(WEEK, 100)), 'text')).toBe('week');
    expect(over(limits(window(FIVE_HOURS, 90), window(WEEK, 100)))).toBe('week');
  });

  it('takes a limit that started over as unused, and one it cannot read as unknown', () => {
    expect(codexUse(limits(window(FIVE_HOURS, 100, -1), window(WEEK, 100, 0)), NOW)).toEqual({
      fiveHour: 0,
      weekFull: false,
    });
    const others = { rateLimitsByLimitId: { other: { primary: window(FIVE_HOURS, 100) } } };
    for (const raw of [null, {}, { rateLimits: null }, others])
      expect(codexUse(raw, NOW)).toEqual({ fiveHour: null, weekFull: false });
  });
});

describe('one work', () => {
  it('shows what it uses, and tells what is left after the result is back', async () => {
    const t = setup();
    t.reads.push(limits(window(FIVE_HOURS, 38)));
    expect(await t.make()).toBe('subscription');
    expect(t.events.map(({ work }) => work?.step)).toEqual([
      { name: 'checking' },
      { name: 'checking' },
      { name: 'subscription', used: 30 },
      undefined,
    ]);
    expect(t.notices()).toEqual([]);
    await vi.waitFor(() =>
      expect(t.notices()).toEqual(['이미지를 만들었습니다. 5시간 한도가 62% 남았습니다.']),
    );
    expect(t.work.active).toBe(false);
  });

  it('says only that it is done when the 5-hour limit is not known', async () => {
    const t = setup();
    t.reads[0] = null;
    expect(await t.make()).toBe('subscription');
    await vi.waitFor(() => expect(t.notices()).toEqual(['이미지를 만들었습니다.']));
  });

  it('uses the API over the limit, and reads the limit anew for every image', async () => {
    const t = setup();
    t.reads.push(limits(window(FIVE_HOURS, 56)));
    const made = await t.work.start('image', '이미지 생성', async (job) => [
      await job.make(t.ways, '1/2'),
      await job.make(t.ways, '2/2'),
    ]);
    expect(made).toEqual(['subscription', 'api']);
    expect(t.events.map(({ work }) => work)).toContainEqual({
      kind: 'image',
      name: '이미지 생성',
      part: '2/2',
      step: { name: 'api', used: 56, reason: 'five-hour' },
    });
  });

  it('refuses a second one, and drops what is left of the last as the next begins', async () => {
    const t = setup();
    const first = t.make();
    await expect(t.make()).rejects.toMatchObject({
      code: 'ai_busy',
      message: '진행 중인 AI 작업이 끝난 뒤 시도해 주세요.',
    });
    await first;
    await t.make();
    await vi.waitFor(() => expect(t.work.active).toBe(false));
    expect(t.notices()).toHaveLength(1);
  });
});

describe('what ChatGPT could not do', () => {
  it('goes on with the API when a limit was met, without asking', async () => {
    const t = setup();
    t.ways.subscription.mockRejectedValueOnce(new ViewError('codex_limit', ''));
    expect(await t.make()).toBe('api');
    expect(t.events.at(-2)?.work?.step).toEqual({ name: 'api', used: 30, reason: 'limit' });
    // The CLI worded it otherwise, but the limit is at its end.
    t.reads.splice(0, 1, limits(window(FIVE_HOURS, 40)), limits(window(FIVE_HOURS, 100)));
    t.ways.subscription.mockRejectedValueOnce(broken());
    expect(await t.make()).toBe('api');
  });

  it('asks for the login and never goes on with the API', async () => {
    const t = setup();
    t.execution.mockRejectedValueOnce(new ViewError('codex_login', ''));
    const asking = t.make().catch((error: unknown) => error);
    await t.asked('login');
    // ChatGPT can be signed in to meanwhile.
    expect(t.work.subscribing).toBe(false);
    t.work.answer('api');
    expect(t.step()).toEqual({ name: 'login' });
    t.work.answer('close');
    expect(await asking).toMatchObject({ code: AI_CANCELLED });
    expect([t.ways.api.mock.calls, t.events.at(-1)]).toEqual([[], { work: null }]);
  });

  it('tells a refusal, and what the server answered, without asking', async () => {
    const t = setup();
    for (const error of [
      new ViewError('IMAGE_REFUSED', '거절'),
      new ServiceApiError('끊김', 'SERVICE_UNAVAILABLE', 503),
    ]) {
      t.ways.subscription.mockRejectedValueOnce(error);
      await expect(t.make()).rejects.toBe(error);
    }
    expect(t.ways.api).not.toHaveBeenCalled();
    expect(t.notices()).toEqual([]);
  });

  it('lets staff choose after any other failure', async () => {
    const t = setup();
    t.ways.subscription.mockRejectedValueOnce(broken()).mockRejectedValueOnce(broken());
    const first = t.make();
    await t.asked('failed');
    expect(t.step()).toEqual({ name: 'failed', message: 'ChatGPT에서 응답을 받지 못했습니다.' });
    t.work.answer('retry');
    await vi.waitFor(() => expect(t.ways.subscription).toHaveBeenCalledTimes(2));
    await t.asked('failed');
    t.work.answer('api');
    expect(await first).toBe('api');
    expect(t.events.map(({ work }) => work?.step)).toContainEqual({
      name: 'api',
      used: 30,
      reason: 'asked',
    });
    t.ways.subscription.mockRejectedValueOnce(new ViewError('comment_response', '링크가 깁니다.'));
    const closed = t.make().catch((error: unknown) => error);
    await t.asked('failed');
    // What was wrong with an answer that came is told as it is.
    expect(t.step()).toMatchObject({ message: '링크가 깁니다.' });
    t.work.answer('close');
    expect(await closed).toMatchObject({ code: AI_CANCELLED });
    expect(() => t.work.answer('other')).toThrow();
  });

  it('tells why the API failed and ends there', async () => {
    const t = setup();
    t.reads[0] = limits(window(FIVE_HOURS, 90));
    const error = new ServiceApiError('한도', 'IMAGE_LIMIT', 429);
    t.ways.api.mockRejectedValueOnce(error);
    await expect(t.make()).rejects.toBe(error);
    expect([t.ways.subscription.mock.calls, t.events.at(-1)]).toEqual([[], { work: null }]);
  });
});

describe('an end from outside', () => {
  it('cancels what runs, whatever came of it, and tells nothing', async () => {
    const t = setup();
    for (const outcome of [() => Promise.reject(broken()), () => Promise.resolve('late')]) {
      let running = false;
      const making = t.work
        .start('image', '이미지 생성', (job) =>
          job.make({
            ...t.ways,
            subscription: async () => {
              running = true;
              await new Promise((resolve) => job.signal.addEventListener('abort', resolve));
              return outcome();
            },
          }),
        )
        .catch((error: unknown) => error);
      await vi.waitFor(() => expect(running).toBe(true));
      expect(t.work.subscribing).toBe(true);
      t.work.answer('cancel');
      expect(await making).toMatchObject({ code: AI_CANCELLED });
      expect([t.work.active, t.work.subscribing, t.step()]).toEqual([false, false, undefined]);
    }
    expect([t.ways.api.mock.calls, t.notices()]).toEqual([[], []]);
  });

  it('closes a window that waits for staff when the app closes, and begins nothing after', async () => {
    const t = setup();
    t.ways.subscription.mockRejectedValue(broken());
    const first = t.make().catch((error: unknown) => error);
    await t.asked('failed');
    // The window alone was closed: the next one starts with nothing.
    await t.work.cancelAndWait();
    expect(await first).toMatchObject({ code: AI_CANCELLED });
    expect([t.work.active, t.events.at(-1)]).toEqual([false, { work: null }]);
    const second = t.make().catch((error: unknown) => error);
    await t.asked('failed');
    await t.work.shutdown();
    expect(await second).toMatchObject({ code: AI_CANCELLED });
    await expect(t.make()).rejects.toMatchObject({ code: 'ai_busy' });
  });

  it('drops the limit it reads after a work when the app closes', async () => {
    const t = setup();
    await t.make();
    await t.work.shutdown();
    expect([t.work.active, t.notices()]).toEqual([false, []]);
  });
});
