import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { PhotoCrop } from '../shared/persona-images';
import { ViewError } from './collection';
import { pythonCommand } from './python';

const failed = () =>
  new ViewError('photo_failed', '사진을 준비하지 못했습니다. 다른 사진을 올려 주세요.');
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export interface PhotoSize {
  width: number;
  height: number;
}
function parseResult(raw: string): PhotoSize {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw failed();
  }
  if (
    object(value) &&
    value.ok === true &&
    Number.isSafeInteger(value.width) &&
    Number.isSafeInteger(value.height)
  )
    return { width: value.width as number, height: value.height as number };
  if (
    object(value) &&
    object(value.error) &&
    typeof value.error.code === 'string' &&
    /^[a-z_]{1,64}$/.test(value.error.code) &&
    typeof value.error.message === 'string' &&
    value.error.message.length <= 2000
  )
    throw new ViewError(value.error.code, value.error.message);
  throw failed();
}

/**
 * Writes `source` as the JPEG the image service takes (2026-12-07): upright, at most 2048 pixels
 * and 1.5MB, optionally only `crop` of it. Runs the app's bundled Pillow (`prepare_photo.py`).
 */
export function launchPhotoToJpeg(projectRoot: string) {
  return (source: string, destination: string, crop?: PhotoCrop) =>
    new Promise<PhotoSize>((resolve, reject) => {
      const { command, prefix } = pythonCommand(projectRoot);
      const child = execFile(
        command,
        [...prefix, '-I', '-B', join(projectRoot, 'local-runtime', 'prepare_photo.py')],
        { timeout: 60_000, maxBuffer: 64 * 1024, windowsHide: true, encoding: 'utf8' },
        (_error, stdout) => {
          // A run that failed or was stopped never printed a result that is ok.
          try {
            resolve(parseResult(stdout));
          } catch (reason) {
            reject(reason);
          }
        },
      );
      child.stdin?.on('error', () => {});
      child.stdin?.end(JSON.stringify({ source, destination, ...(crop ? { crop } : {}) }));
    });
}
