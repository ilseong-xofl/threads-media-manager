import { spawn, type ChildProcess } from 'node:child_process';
import { AI_LIMITS, type AiWorkKind } from '../shared/ai-work';
import type { CodexExecution } from './codex-connection';
import { isObject } from './managed-threads-store';

const TIMEOUT = 10_000;
const DAY_MINUTES = 24 * 60;

/** What is used of the employee's ChatGPT, as far as it is known. */
export interface CodexUse {
  /** The share used of the 5-hour limit (%); null without one, as on Pro. */
  fiveHour: number | null;
  /** A limit of a day or longer is used up. */
  weekFull: boolean;
}
/** Reads the plan's own limits from `account/rateLimits/read`. */
export function codexUse(raw: unknown, now: number): CodexUse {
  const limits = isObject(raw) && isObject(raw.rateLimits) ? raw.rateLimits : {};
  const use: CodexUse = { fiveHour: null, weekFull: false };
  for (const window of [limits.primary, limits.secondary]) {
    if (!isObject(window) || typeof window.usedPercent !== 'number') continue;
    // A limit that has started over since is not used at all.
    const over = typeof window.resetsAt === 'number' && window.resetsAt * 1000 <= now;
    const used = over ? 0 : window.usedPercent;
    // Told by its length: Pro has the weekly limit as `primary`.
    if (typeof window.windowDurationMins === 'number' && window.windowDurationMins < DAY_MINUTES)
      use.fiveHour = Math.max(use.fiveHour ?? 0, used);
    else if (used >= 100) use.weekFull = true;
  }
  return use;
}
/** The limit that sends the work to the API, or null while the subscription is used. */
export function codexOver(kind: AiWorkKind, use: CodexUse): 'week' | 'five-hour' | null {
  if (use.weekFull) return 'week';
  return use.fiveHour !== null && use.fiveHour > AI_LIMITS[kind] ? 'five-hour' : null;
}

/** Asks `codex app-server` for the limits of the login and ends it; null when that fails. */
export function readCodexLimits(
  execution: CodexExecution,
  version: string,
  signal: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    let answer: unknown = null;
    let text = '';
    let killer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (killer) return;
      child.stdin?.end();
      child.kill();
      killer = setTimeout(() => child.kill('SIGKILL'), 2000);
    };
    const send = (message: object) => child.stdin?.write(`${JSON.stringify(message)}\n`);
    try {
      child = spawn(
        execution.command,
        ['app-server', ...execution.args, '--disable', 'apps', '--disable', 'plugins'],
        {
          cwd: execution.env.CODEX_HOME,
          env: execution.env,
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      );
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(stop, TIMEOUT);
    const finish = () => {
      clearTimeout(timer);
      clearTimeout(killer);
      signal.removeEventListener('abort', stop);
      resolve(answer);
    };
    child.once('error', finish);
    child.once('close', finish);
    child.stdin?.on('error', () => {});
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      text += chunk;
      if (text.length > 512 * 1024) return stop();
      const lines = text.split('\n');
      text = lines.pop()!;
      for (const line of lines) {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isObject(message) || 'method' in message) continue;
        if (message.id === 1 && message.result) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (message.id === 1 || message.id === 2) {
          answer = message.result ?? null;
          stop();
        }
      }
    });
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop);
    send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'threads_media_manager', version } },
    });
  });
}
