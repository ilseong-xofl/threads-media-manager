import { lstat, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AiWorkName } from '../shared/ai-work';
import type { AiJob, AiWork } from './ai-work';
import { captionArguments, runProcess } from './caption-generator';

/** The whole request the server takes. */
export const AI_TEXT_BODY_LIMIT = 8 * 1024 ** 2;

/** What ChatGPT or the API is asked to write: both get the same. */
export interface AiText<T> {
  /** The work's own folder, which holds the `images`. */
  directory: string;
  images: string[];
  instructions: string;
  /** The data the instructions call stdin. */
  stdin: object;
  schema: object;
  timeout: number;
  /** The largest answer read from the CLI, in bytes. */
  limit: number;
  /** Checks the answer, whichever way it came. */
  parse(result: unknown): T;
}
/** The body of `POST /api/v1/ai-texts`. */
export interface AiTextBody {
  instructions: string;
  input: string;
  schema: object;
  /** JPEGs as base64. */
  images: string[];
}

/** Writes texts as the one AI work, with the app's own Codex CLI or the server. */
export class AiTexts {
  constructor(
    private readonly work: Pick<AiWork, 'start' | 'cancel'>,
    private readonly send: (body: AiTextBody, signal: AbortSignal) => Promise<unknown>,
  ) {}
  start<T>(name: AiWorkName, action: (job: AiJob) => Promise<T>): Promise<T> {
    return this.work.start('text', name, action);
  }
  cancel(): void {
    this.work.cancel();
  }
  write<T>(job: AiJob, text: AiText<T>): Promise<T> {
    const { directory, images, instructions, schema } = text;
    const stdin = JSON.stringify(text.stdin);
    return job.make({
      subscription: async (execution) => {
        const path = join(directory, 'result.json');
        // Nothing of an earlier try is read as the answer.
        await rm(path, { force: true });
        await writeFile(join(directory, 'schema.json'), JSON.stringify(schema), { mode: 0o600 });
        const run = runProcess(
          execution.command,
          captionArguments(directory, images, undefined, execution.args, instructions),
          directory,
          stdin,
          text.timeout,
          true,
          execution.env,
        );
        job.signal.addEventListener('abort', run.cancel);
        if (job.signal.aborted) run.cancel();
        try {
          await run.result;
        } finally {
          job.signal.removeEventListener('abort', run.cancel);
        }
        const info = await lstat(path);
        if (!info.isFile() || info.nlink !== 1 || info.size > text.limit)
          throw new Error('result limit');
        return text.parse(JSON.parse(await readFile(path, 'utf8')));
      },
      api: async () => {
        const files = await Promise.all(images.map((name) => readFile(join(directory, name))));
        const body: AiTextBody = {
          instructions,
          input: stdin,
          schema,
          images: files.map((file) => file.toString('base64')),
        };
        while (
          body.images.length > 0 &&
          Buffer.byteLength(JSON.stringify(body)) > AI_TEXT_BODY_LIMIT
        )
          body.images.pop();
        return text.parse(await this.send(body, job.signal));
      },
    });
  }
}
