import { AI_CANCELLED } from '../shared/ai-work';
import type { AiWork } from './ai-work';
import type { CodexExecution } from './codex-connection';
import { ViewError } from './collection';

/** For tests: always ChatGPT, whose failures come out as they are instead of asking staff. */
export function directWork(
  execution: () => Promise<CodexExecution> = async () => ({ command: 'codex', args: [], env: {} }),
): Pick<AiWork, 'start' | 'cancel'> {
  let abort = new AbortController();
  return {
    start: async (_kind, _name, action) => {
      const { signal } = (abort = new AbortController());
      try {
        return await action({
          signal,
          make: async (ways) => ways.subscription(await execution()),
        });
      } catch (error) {
        throw signal.aborted ? new ViewError(AI_CANCELLED, 'cancelled') : error;
      }
    },
    cancel: () => abort.abort(),
  };
}
