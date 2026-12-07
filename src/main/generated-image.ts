import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { ViewError } from './collection';

// What every use of the Codex CLI's own image tool shares.

const MAX_FILE = 16 * 1024 ** 2;

/** Arguments of `captionArguments` with the image tool turned on; every other tool stays off. */
export function withImageTool(args: string[]): string[] {
  const next = [...args];
  next[next.indexOf('image_generation') - 1] = '--enable';
  return next;
}

function beneath(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !!rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
export async function boundedFile(path: string, max: number): Promise<Buffer> {
  if ((await realpath(path)) !== path) throw new Error('Symlink');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size < 1 || info.size > max)
      throw new Error('Invalid file');
    const bytes = await file.readFile();
    const after = await file.stat();
    if (bytes.length !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs)
      throw new Error('File changed');
    return bytes;
  } finally {
    await file.close();
  }
}
export function imageExtension(bytes: Buffer): 'png' | 'jpg' | 'webp' {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    return 'webp';
  throw new ViewError('content_image', '생성된 이미지 파일을 확인하지 못했습니다.');
}

/**
 * The bytes of an image the CLI says it made: a new file in the job's folder or under the CLI's
 * `generated_images`, and none of the job's inputs. The path is compared as the disk spells it, as
 * the model may write a Windows path in another case or with other slashes.
 */
export async function generatedImage(
  path: string,
  run: {
    directory: string;
    codexHome: string;
    /** The names of the attached images in `directory`. */
    inputs: string[];
    /** When the run started, in epoch ms. */
    started: number;
    valid(bytes: Buffer): boolean;
  },
): Promise<Buffer> {
  const info = await lstat(path);
  const real = await realpath(path);
  const roots = await Promise.all(
    [run.directory, join(run.codexHome, 'generated_images')].map((root) =>
      realpath(root).catch(() => null),
    ),
  );
  if (
    !info.isFile() ||
    !roots.some((root) => root !== null && beneath(root, real)) ||
    run.inputs.some((name) => real === join(roots[0]!, name))
  )
    throw new ViewError('content_image', '이번 실행에서 생성한 이미지 경로를 확인하지 못했습니다.');
  if (info.mtimeMs < run.started - 2000)
    throw new ViewError('content_image', '새로 생성된 이미지가 아닙니다.');
  const bytes = await boundedFile(real, MAX_FILE);
  imageExtension(bytes);
  if (!run.valid(bytes))
    throw new ViewError('content_image', '생성된 이미지가 손상되었거나 크기 한도를 초과했습니다.');
  return bytes;
}
