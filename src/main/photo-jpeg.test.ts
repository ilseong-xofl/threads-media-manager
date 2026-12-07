import { execFile, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { launchPhotoToJpeg } from './photo-jpeg';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
vi.mock('./python', () => ({
  pythonCommand: () => ({ command: 'mock-python-never-executed', prefix: [] }),
}));
afterEach(() => {
  vi.clearAllMocks();
});

function launch(crop?: { x: number; y: number; width: number; height: number }) {
  const child = { stdin: { on: vi.fn(), end: vi.fn() } };
  vi.mocked(execFile).mockReturnValue(child as unknown as ChildProcess);
  const result = launchPhotoToJpeg('/synthetic-app')('/photos/사진.png', '/work/a.jpg', crop);
  const call = vi.mocked(execFile).mock.calls.at(-1)!;
  const finish = call[3];
  if (typeof finish !== 'function') throw new Error('Missing execFile callback');
  return { child, result, call, finish };
}

it('hands the bundled worker the two paths and the crop, and returns the size', async () => {
  const crop = { x: 370, y: 0, width: 270, height: 480 };
  const { child, result, call, finish } = launch(crop);
  expect(call[1]).toEqual([
    '-I',
    '-B',
    join('/synthetic-app', 'local-runtime', 'prepare_photo.py'),
  ]);
  expect(JSON.parse(child.stdin.end.mock.calls[0][0])).toEqual({
    source: '/photos/사진.png',
    destination: '/work/a.jpg',
    crop,
  });
  finish(null, '{"ok":true,"width":270,"height":480}\n', '');
  await expect(result).resolves.toEqual({ width: 270, height: 480 });
});

it.each([
  ['{"ok":false,"error":{"code":"photo_heic","message":"JPG나 PNG로 올려 주세요."}}', 'photo_heic'],
  ['', 'photo_failed'],
  ['{"ok":true}', 'photo_failed'],
])('says why a photo cannot be used: %s', async (stdout, code) => {
  const { result, finish } = launch();
  finish(new Error('exit 1'), stdout, '');
  await expect(result).rejects.toMatchObject({ code });
});
