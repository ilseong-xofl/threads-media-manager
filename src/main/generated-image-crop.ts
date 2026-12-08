import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { ViewError } from './collection';
import { pythonCommand } from './python';

const failed = () =>
  new ViewError('crop_failed', '생성된 이미지를 크롭하지 못했습니다. 잠시 후 시도해 주세요.');
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function assertResult(raw: string): void {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw failed();
  }
  if (object(value) && value.ok === true) return;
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
 * Crops 1px from each edge of a generated post image and writes a clean high-quality JPEG without
 * metadata. Runs the app's bundled Pillow (`crop_generated_image.py`).
 */
export function launchCropGeneratedImage(projectRoot: string) {
  return (source: string, destination: string) =>
    new Promise<void>((resolve, reject) => {
      const { command, prefix } = pythonCommand(projectRoot);
      const child = execFile(
        command,
        [...prefix, '-I', '-B', join(projectRoot, 'local-runtime', 'crop_generated_image.py')],
        { timeout: 60_000, maxBuffer: 64 * 1024, windowsHide: true, encoding: 'utf8' },
        (error, stdout) => {
          try {
            assertResult(stdout);
            if (error) throw failed();
            resolve();
          } catch (reason) {
            reject(reason);
          }
        },
      );
      child.stdin?.on('error', () => {});
      child.stdin?.end(JSON.stringify({ source, destination }));
    });
}
