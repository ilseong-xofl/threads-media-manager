import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import type { DailyPersona } from '../shared/daily';
import { DailyGenerator } from './daily-generator';
import { SubscriptionImages, subscriptionInstruction, subscriptionUse } from './subscription-image';

vi.mock('node:child_process', () => ({ spawn: vi.fn(), execFile: vi.fn() }));
const homes: string[] = [];
afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(homes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

type Child = ChildProcess & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough };
interface Run {
  args: string[];
  cwd: string;
  stdin: string;
  child: Child;
}
const png = Buffer.from('89504e470d0a1a0a0000000063327061', 'hex');
const jpeg = Buffer.from('ffd8ffe000000000', 'hex');
const plan = { prompt: 'A photo.\n\nNotes: {"pose":"손을 흔듦"}  ', width: 1008, height: 1792 };
const NOW = Date.UTC(2026, 11, 7, 3);
const window = (usedPercent: number, seconds: number | null = null) => ({
  usedPercent,
  resetsAt: seconds === null ? null : NOW / 1000 + seconds,
});
const limits = (primary: object, secondary: object | null = null, more?: object) => ({
  rateLimits: { primary, secondary },
  ...(more ? { rateLimitsByLimitId: more } : {}),
});

/** A CLI that answers the limits and makes an image the way `exec` does. */
async function setup() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'tmm-codex-test-')));
  homes.push(home);
  const folder = join(home, 'generated_images', 'thread');
  let saved = 0;
  const runs: Run[] = [];
  const server = { answers: [] as unknown[], messages: [] as unknown[], starts: 0 };
  const finish = async ({ cwd, child }: Run, result: object, code = 0) => {
    await writeFile(join(cwd, 'result.json'), JSON.stringify(result));
    child.emit('close', code);
  };
  const make = async (run: Run) => {
    await mkdir(folder, { recursive: true });
    const path = join(folder, `exec-${++saved}.png`);
    await writeFile(path, png);
    await finish(run, { outcome: 'made', path });
  };
  const exec = vi.fn<(run: Run) => unknown>(make);
  vi.mocked(spawn).mockImplementation(((
    _command: string,
    args: string[],
    { cwd }: { cwd: string },
  ) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdin: new PassThrough(),
      kill: vi.fn(() => {
        queueMicrotask(() => child.emit('close', null));
        return true;
      }),
    }) as unknown as Child;
    if (args[0] === 'app-server') {
      server.starts += 1;
      const answer = server.answers.length > 1 ? server.answers.shift() : server.answers[0];
      child.stdin.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString().trim().split('\n')) {
          const message = JSON.parse(line) as { id?: number; method: string };
          server.messages.push(message);
          if (answer === undefined) child.emit('close', 1);
          else if (message.id)
            child.stdout.write(
              `${JSON.stringify({ id: message.id, result: message.id === 1 ? { userAgent: 'x' } : answer })}\n`,
            );
        }
      });
      return child;
    }
    const run: Run = { args, cwd, stdin: '', child };
    child.stdin.on('data', (chunk: Buffer) => {
      run.stdin += chunk.toString();
    });
    child.stdin.on('finish', () => {
      runs.push(run);
      void exec(run);
    });
    return child;
  }) as unknown as typeof spawn);
  const connection = {
    execution: vi.fn(async () => ({
      command: '/synthetic/codex',
      args: ['-c', 'forced_login_method="chatgpt"'],
      env: { CODEX_HOME: home },
    })),
  };
  const images = new SubscriptionImages(
    connection,
    () => true,
    '1.2.3',
    () => NOW,
  );
  const stop = new AbortController();
  const ask = (photos: Buffer[] = []) => images.make(plan, async () => photos, stop.signal);
  return { ask, stop, runs, exec, finish, make, server, home, folder, connection };
}

it('hands the prompt over unchanged with the photos in order, and takes the PNG as it is', async () => {
  const t = await setup();
  t.server.answers = [limits(window(79, 60))];
  let attached: Buffer[] = [];
  t.exec.mockImplementationOnce(async (run) => {
    const names = run.args.filter((_, index) => run.args[index - 1] === '--image');
    attached = await Promise.all(names.map((name) => readFile(name)));
    expect(run.args.at(-1)).toContain(JSON.stringify(names));
    await t.make(run);
  });
  expect(await t.ask([jpeg, png])).toEqual({ bytes: png, ext: 'png' });
  expect(attached).toEqual([jpeg, png]);
  const [{ args, stdin, cwd }] = t.runs;
  expect(stdin).toBe(`${plan.prompt}\n\nSize: 1008x1792 pixels (width x height).`);
  expect(args.slice(0, 3)).toEqual(['exec', '-c', 'forced_login_method="chatgpt"']);
  expect(args[args.indexOf('image_generation') - 1]).toBe('--enable');
  expect(args[args.indexOf('shell_tool') - 1]).toBe('--disable');
  expect(args.at(-1)).toContain('exactly once');
  expect(args.at(-1)).not.toContain('손을 흔듦');
  expect(t.server.messages).toMatchObject([
    { id: 1, method: 'initialize', params: { clientInfo: { version: '1.2.3' } } },
    { method: 'initialized' },
    { id: 2, method: 'account/rateLimits/read' },
  ]);
  // Neither the working folder nor the CLI's own copy stays behind.
  expect([existsSync(cwd), await readdir(join(t.home, 'generated_images'))]).toEqual([false, []]);
});

it('never words its instruction like an error of the CLI', () => {
  expect(subscriptionInstruction(['/tmp/image-1.jpg'])).not.toMatch(
    /limit|quota|429|401|log(?:ged)? in|unsupported|not found|does not exist|denied/i,
  );
});

it('counts a limit as used up from 80%, until the last one starts over', () => {
  const use = (raw: unknown) => subscriptionUse(raw, NOW);
  expect(use(limits(window(79, 60), window(79, 900)))).toEqual({ usedUp: false, until: null });
  expect(use(limits(window(80, 61), window(20, 900)))).toEqual({
    usedUp: true,
    until: NOW + 120_000,
  });
  expect(
    use(limits(window(100, 60), window(85, 600), { other: { primary: window(90, 1200) } })),
  ).toEqual({ usedUp: true, until: NOW + 1_200_000 });
  expect(use(limits(window(95)))).toEqual({ usedUp: true, until: null });
  expect(use(limits(window(100, -60)))).toEqual({ usedUp: false, until: null });
  for (const raw of [null, {}, { rateLimits: null }]) expect(use(raw)).toBeNull();
});

it('makes nothing once the limit is used up, and makes one when it cannot be read', async () => {
  const t = await setup();
  t.server.answers = [limits(window(80, 600))];
  await expect(t.ask()).rejects.toMatchObject({
    code: 'image_subscription_limit',
    until: NOW + 600_000,
  });
  expect(t.runs).toEqual([]);
  t.server.answers = [];
  await expect(t.ask()).resolves.toMatchObject({ ext: 'png' });
});

it('reads the time when the run itself meets the limit', async () => {
  const t = await setup();
  const meet = ({ child }: Run) => {
    child.stdout.write('{"type":"thread.started","thread_id":"a401"}\n');
    child.stdout.write(`{"type":"error","message":"You've hit your usage limit."}\n`);
    setImmediate(() => child.emit('close', 1));
  };
  t.exec.mockImplementation(meet);
  t.server.answers = [limits(window(70, 600)), limits(window(100, 600))];
  await expect(t.ask()).rejects.toMatchObject({ until: NOW + 600_000 });
  t.server.answers = [limits(window(70, 600))];
  await expect(t.ask()).rejects.toMatchObject({ code: 'codex_limit', until: null });
  expect(t.runs).toHaveLength(2);
});

it('tells a refusal and a failure apart, and never tries twice', async () => {
  const t = await setup();
  t.server.answers = [limits(window(10, 600))];
  const answer = (result: object) => t.exec.mockImplementationOnce((run) => t.finish(run, result));
  answer({ outcome: 'refused', path: '' });
  await expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_REFUSED' });
  answer({ outcome: 'failed', path: '' });
  await expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_FAILED' });
  expect(t.runs).toHaveLength(2);
  t.connection.execution.mockRejectedValueOnce(new Error('keyring'));
  await expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_FAILED' });
});

it('takes only a new image of its own run', async () => {
  const t = await setup();
  const elsewhere = join(t.home, 'other.png');
  await writeFile(elsewhere, png);
  for (const path of [elsewhere, 'exec-1.png', join(t.folder, 'missing.png')]) {
    t.exec.mockImplementationOnce((run) => t.finish(run, { outcome: 'made', path }));
    await expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_FAILED' });
  }
  t.exec.mockImplementationOnce((run) =>
    t.finish(run, { outcome: 'made', path: join(run.cwd, 'image-1.png') }),
  );
  await expect(t.ask([png])).rejects.toMatchObject({ code: 'IMAGE_FAILED' });
  expect(await readFile(elsewhere)).toEqual(png);
});

it('stops the CLI when it is no longer wanted', async () => {
  const t = await setup();
  t.server.answers = [limits(window(10, 600))];
  t.exec.mockImplementationOnce(() => {});
  const asked = expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_CANCELLED' });
  await vi.waitFor(() => expect(t.runs).toHaveLength(1));
  t.stop.abort();
  await asked;
  expect([existsSync(t.runs[0].cwd), t.server.starts]).toEqual([false, 1]);
});

it('gives up after five minutes', async () => {
  const t = await setup();
  t.exec.mockImplementationOnce(() => {});
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const asked = expect(t.ask()).rejects.toMatchObject({ code: 'caption_timeout' });
    while (!t.runs.length) await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1000);
    expect(t.runs[0].child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await asked;
  } finally {
    vi.useRealTimers();
  }
});

it('runs beside text being written and other images', async () => {
  const t = await setup();
  const held: Run[] = [];
  t.exec.mockImplementation((run) => void held.push(run));
  const generator = new DailyGenerator(t.connection);
  const persona = { name: '지은', description: '', language: 'ko' } as DailyPersona;
  const posts = generator.generate(persona, [], '2026-12-07');
  const images = [t.ask(), t.ask()];
  await vi.waitFor(() => expect(held).toHaveLength(3));
  expect(generator.active).toBe(true);
  for (const run of held) {
    if (run.args.includes('--json')) await t.make(run);
    else await t.finish(run, { posts: ['하나', '둘', '셋'] });
  }
  expect(await posts).toHaveLength(3);
  expect(await Promise.all(images)).toHaveLength(2);
});
