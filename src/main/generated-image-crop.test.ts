import { execFile, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { launchCropGeneratedImage } from './generated-image-crop';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
vi.mock('./python', () => ({
  pythonCommand: () => ({ command: 'mock-python-never-executed', prefix: ['-X', 'utf8'] }),
}));
afterEach(() => {
  vi.clearAllMocks();
});

function launch() {
  const child = { stdin: { on: vi.fn(), end: vi.fn() } };
  vi.mocked(execFile).mockReturnValue(child as unknown as ChildProcess);
  const result = launchCropGeneratedImage('/synthetic-app')('/studio/raw.png', '/studio/kept.jpg');
  const call = vi.mocked(execFile).mock.calls.at(-1)!;
  const finish = call[3];
  if (typeof finish !== 'function') throw new Error('Missing execFile callback');
  return { child, result, call, finish };
}

it('hands the bundled worker the source and destination paths', async () => {
  const { child, result, call, finish } = launch();
  expect(call[0]).toBe('mock-python-never-executed');
  expect(call[1]).toEqual([
    '-X',
    'utf8',
    '-I',
    '-B',
    join('/synthetic-app', 'local-runtime', 'crop_generated_image.py'),
  ]);
  expect(call[2]).toMatchObject({ timeout: 60_000, windowsHide: true });
  expect(JSON.parse(child.stdin.end.mock.calls[0][0])).toEqual({
    source: '/studio/raw.png',
    destination: '/studio/kept.jpg',
  });
  finish(null, '{"ok":true}\n', '');
  await expect(result).resolves.toBeUndefined();
});

it.each([
  [
    new Error('exit 1'),
    '{"ok":false,"error":{"code":"crop_too_small","message":"생성된 이미지 크기가 너무 작아 자를 수 없습니다."}}',
    'crop_too_small',
  ],
  [new Error('spawn ENOENT'), '', 'crop_failed'],
  [null, 'not json', 'crop_failed'],
  [new Error('exit 1'), '{"ok":false,"error":{"code":"Bad","message":"x"}}', 'crop_failed'],
  [new Error('killed'), '{"ok":true}', 'crop_failed'],
])('reports worker failures cleanly: %s', async (error, stdout, code) => {
  const { result, finish } = launch();
  finish(error, stdout, '');
  await expect(result).rejects.toMatchObject({ code });
});
