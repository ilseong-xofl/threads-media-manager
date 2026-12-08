import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import type { DailyPersona } from '../shared/daily';
import { AI_TEXT_BODY_LIMIT, AiTexts, type AiText, type AiTextBody } from './ai-text';
import { AiWork } from './ai-work';
import { readCodexLimits } from './codex-limits';
import { DailyGenerator, dailyPrompt } from './daily-generator';

vi.mock('node:child_process', () => ({ spawn: vi.fn(), execFile: vi.fn() }));
const directories: string[] = [];
afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const persona = { name: '지은', description: '두 아이 엄마', language: 'ko' } as DailyPersona;
const child = () =>
  Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    kill: vi.fn(),
  });
/** Texts of a ChatGPT whose 5-hour limit is used up to `used`. */
function setup(used: number) {
  const send = vi.fn<(body: AiTextBody, signal: AbortSignal) => Promise<unknown>>();
  const primary = { windowDurationMins: 300, usedPercent: used, resetsAt: null };
  const work = new AiWork({
    connection: { execution: async () => ({ command: 'codex', args: [], env: {} }) },
    limits: async () => ({ rateLimits: { primary } }),
    onChange: ({ work: shown }) => {
      if (shown?.step.name === 'failed') queueMicrotask(() => work.answer('retry'));
    },
  });
  return { texts: new AiTexts(work, send), send };
}

it('has the API write from the same words and checks its answer the same way', async () => {
  const { texts, send } = setup(81);
  const generator = new DailyGenerator(texts);
  send.mockResolvedValueOnce({ posts: [' 하나 ', '둘', '셋'] });
  const posts = await generator.generate(persona, ['지난 글'], '2026-12-08');
  expect(posts.map((post) => post.text)).toEqual(['하나', '둘', '셋']);
  const [body] = send.mock.lastCall!;
  expect(body).toEqual({
    instructions: dailyPrompt('ko'),
    input: JSON.stringify({
      today: '2026-12-08',
      persona: { name: persona.name, description: persona.description },
      recentPosts: ['지난 글'],
    }),
    schema: expect.objectContaining({ required: ['posts'], additionalProperties: false }),
    images: [],
  });
  send.mockResolvedValueOnce({ posts: ['하나', '둘'] });
  await expect(generator.generate(persona, [], '2026-12-08')).rejects.toMatchObject({
    code: 'daily_generation',
  });
  expect(spawn).not.toHaveBeenCalled();
});

it('sends the photos in order, without the last ones when they are too large together', async () => {
  const { texts, send } = setup(81);
  const directory = await mkdtemp(join(tmpdir(), 'tmm-text-test-'));
  directories.push(directory);
  // Base64 adds a third.
  const size = AI_TEXT_BODY_LIMIT / 4;
  const images = ['image-1.jpg', 'image-2.jpg', 'image-3.jpg'];
  for (const [index, name] of images.entries())
    await writeFile(join(directory, name), Buffer.alloc(size, index + 1));
  send.mockResolvedValue({ text: 'ok' });
  const text = { directory, images, instructions: 'Write.', stdin: {}, schema: {}, timeout: 1 };
  const write = (parts: Partial<AiText<unknown>> = {}) =>
    texts.start('캡션 생성', (job) =>
      texts.write(job, { ...text, limit: 1, parse: (result) => result, ...parts }),
    );
  expect(await write()).toEqual({ text: 'ok' });
  const [body] = send.mock.lastCall!;
  expect(body.images.map((image) => Buffer.from(image, 'base64')[0])).toEqual([1, 2]);
  expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(AI_TEXT_BODY_LIMIT);
});

it('never reads the answer of an earlier try', async () => {
  const { texts } = setup(10);
  const left: boolean[] = [];
  vi.mocked(spawn).mockImplementation(((
    _command: string,
    _args: string[],
    { cwd }: { cwd: string },
  ) => {
    const process = child();
    process.stdin.on('finish', async () => {
      left.push(existsSync(join(cwd, 'result.json')));
      const posts = left.length === 1 ? ['하나'] : ['하나', '둘', '셋'];
      await writeFile(join(cwd, 'result.json'), JSON.stringify({ posts }));
      process.emit('close', 0);
    });
    process.stdin.resume();
    return process;
  }) as unknown as typeof spawn);
  const generator = new DailyGenerator(texts);
  expect(await generator.generate(persona, [], '2026-12-08')).toHaveLength(3);
  expect(left).toEqual([false, false]);
});

it('asks the CLI for the limits, and knows none when it fails', async () => {
  const messages: unknown[] = [];
  const answer = { rateLimits: { primary: null, secondary: null } };
  let works = true;
  vi.mocked(spawn).mockImplementation((() => {
    const process = child();
    process.kill.mockImplementation(() => queueMicrotask(() => process.emit('close', null)));
    process.stdin.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().trim().split('\n')) {
        const message = JSON.parse(line) as { id?: number };
        messages.push(message);
        if (!works) process.emit('close', 1);
        else if (message.id)
          process.stdout.write(
            `${JSON.stringify({ id: message.id, result: message.id === 1 ? {} : answer })}\n`,
          );
      }
    });
    return process;
  }) as unknown as typeof spawn);
  const execution = { command: 'codex', args: ['-c', 'a="b"'], env: { CODEX_HOME: '/synthetic' } };
  const read = () => readCodexLimits(execution, '1.2.3', new AbortController().signal);
  expect(await read()).toEqual(answer);
  expect(messages).toMatchObject([
    { id: 1, method: 'initialize', params: { clientInfo: { version: '1.2.3' } } },
    { method: 'initialized' },
    { id: 2, method: 'account/rateLimits/read' },
  ]);
  expect(vi.mocked(spawn).mock.lastCall![1].slice(0, 3)).toEqual(['app-server', '-c', 'a="b"']);
  works = false;
  expect(await read()).toBeNull();
});
