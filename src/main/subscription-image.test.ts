import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { SubscriptionImages, subscriptionInstruction } from './subscription-image';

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
/** A CLI that makes an image the way `exec` does. */
async function setup() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'tmm-codex-test-')));
  homes.push(home);
  const folder = join(home, 'generated_images', 'thread');
  let saved = 0;
  const runs: Run[] = [];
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
  const execution = {
    command: '/synthetic/codex',
    args: ['-c', 'forced_login_method="chatgpt"'],
    env: { CODEX_HOME: home },
  };
  const images = new SubscriptionImages(() => true);
  const stop = new AbortController();
  const ask = (photos: Buffer[] = []) => images.make(execution, plan, photos, stop.signal);
  return { ask, stop, runs, exec, finish, make, home, folder };
}

it('hands the prompt over unchanged with the photos in order, and takes the PNG as it is', async () => {
  const t = await setup();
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
  // Neither the working folder nor the CLI's own copy stays behind.
  expect([existsSync(cwd), await readdir(join(t.home, 'generated_images'))]).toEqual([false, []]);
});

it('never words its instruction like an error of the CLI', () => {
  expect(subscriptionInstruction(['/tmp/image-1.jpg'])).not.toMatch(
    /limit|quota|429|401|log(?:ged)? in|unsupported|not found|does not exist|denied/i,
  );
});

it('tells a limit, a refusal and a failure apart, and never tries twice', async () => {
  const t = await setup();
  t.exec.mockImplementationOnce(({ child }) => {
    child.stdout.write('{"type":"thread.started","thread_id":"a401"}\n');
    child.stdout.write(`{"type":"error","message":"You've hit your usage limit."}\n`);
    setImmediate(() => child.emit('close', 1));
  });
  await expect(t.ask()).rejects.toMatchObject({ code: 'codex_limit' });
  const answer = (result: object) => t.exec.mockImplementationOnce((run) => t.finish(run, result));
  answer({ outcome: 'refused', path: '' });
  await expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_REFUSED' });
  answer({ outcome: 'failed', path: '' });
  await expect(t.ask()).rejects.toMatchObject({ code: 'IMAGE_FAILED' });
  expect(t.runs).toHaveLength(3);
});

it('takes only a new image of its own run', async () => {
  const t = await setup();
  const elsewhere = join(t.home, 'other.png');
  await writeFile(elsewhere, png);
  for (const path of [elsewhere, 'exec-1.png', join(t.folder, 'missing.png')]) {
    t.exec.mockImplementationOnce((run) => t.finish(run, { outcome: 'made', path }));
    await expect(t.ask()).rejects.toThrow();
  }
  t.exec.mockImplementationOnce((run) =>
    t.finish(run, { outcome: 'made', path: join(run.cwd, 'image-1.png') }),
  );
  await expect(t.ask([png])).rejects.toThrow();
  expect(await readFile(elsewhere)).toEqual(png);
});

it('stops the CLI when it is no longer wanted', async () => {
  const t = await setup();
  t.exec.mockImplementationOnce(() => {});
  const asked = expect(t.ask()).rejects.toMatchObject({ code: 'caption_cancelled' });
  await vi.waitFor(() => expect(t.runs).toHaveLength(1));
  t.stop.abort();
  await asked;
  expect(existsSync(t.runs[0].cwd)).toBe(false);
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
