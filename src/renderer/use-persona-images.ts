import { useCallback, useEffect, useRef, useState } from 'react';
import {
  currentWays,
  START_WAYS,
  type ImageResult,
  type ImageStudioView,
  type PersonaImages,
} from '../shared/persona-images';
import {
  emptyImageDraft,
  emptyImageStudio,
  withShared,
  type ImageDraft,
} from './persona-image-model';
import { useToast } from './toast';

/**
 * The saved people and places (2026-12-07), read once `needed`, and the studios of the personas
 * whose windows were opened. Work goes on in the main process when a window closes, so its
 * failures are told from here.
 */
export function usePersonaImages(needed: boolean) {
  const notify = useToast();
  const [saved, setSaved] = useState<PersonaImages[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [studios, setStudios] = useState<Record<string, ImageStudioView>>({});
  /** The last studio that arrived, whichever persona's: it has the people and places as they are now. */
  const [last, setLast] = useState<ImageStudioView | null>(null);
  /** Images being made for the employee; the last studio that arrived knows best. */
  const [running, setRunning] = useState(0);
  /** How images can be made now, told by the last studio too; the time that passes ends a limit. */
  const [lastWays, setWays] = useState(START_WAYS);
  const [now, setNow] = useState(Date.now);
  const ways = currentWays(lastWays, now);
  useEffect(() => {
    if (ways.until === null) return;
    // Looks again every minute: a computer that slept, or a limit weeks away.
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(ways.until - Date.now(), 0), 60_000),
    );
    return () => clearTimeout(timer);
  }, [ways.until, now]);
  const [drafts, setDrafts] = useState<Record<string, ImageDraft>>({});
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    const read = ++reads.current;
    setProblem(null);
    const result = await window.threadsMedia.getPersonaImages().catch(() => null);
    if (read !== reads.current) return;
    if (result?.personas) setSaved(result.personas);
    else setProblem(result?.problem?.message ?? '인물·장소를 불러오지 못했습니다.');
  }, []);
  useEffect(() => {
    if (needed) void refresh();
  }, [needed, refresh]);
  const show = useCallback((studio: ImageStudioView) => {
    setStudios((now) => ({ ...now, [studio.personaId]: studio }));
    setLast(studio);
    setRunning(studio.running);
    setWays(studio.ways);
    setNow(Date.now());
  }, []);
  useEffect(() => window.threadsMedia.onImageStudio(show), [show]);
  /** Runs one action; its failure shows as a toast, and so does `done` when it worked. */
  const run = useCallback(
    async (action: Promise<ImageResult>, done?: string) => {
      const result = await action.catch(() => null);
      if (result?.status === 'cancelled') return false;
      if (result?.status !== 'ok') {
        notify({
          error: true,
          message:
            result?.problem?.message ??
            '이미지 작업 결과를 확인하지 못했습니다. 창을 닫고 열어 주세요.',
        });
        return false;
      }
      if (done) notify({ message: done });
      return true;
    },
    [notify],
  );
  /** Reads a persona's studio as a window of it opens. */
  const open = useCallback(
    (personaId: string) =>
      run(
        window.threadsMedia.getImageStudio({ personaId }).then((result) => {
          if (result.studio) show(result.studio);
          return result;
        }),
      ),
    [run, show],
  );
  return {
    saved,
    problem,
    running,
    ways,
    now,
    refresh,
    open,
    run,
    of: (personaId: string) => saved?.find((item) => item.personaId === personaId) ?? null,
    studio: (personaId: string) => {
      const studio = studios[personaId] ?? emptyImageStudio(personaId);
      return last ? withShared(studio, last) : studio;
    },
    draft: (personaId: string) => drafts[personaId] ?? emptyImageDraft,
    edit: useCallback(
      (personaId: string, change: (draft: ImageDraft) => Partial<ImageDraft>) =>
        setDrafts((now) => {
          const draft = now[personaId] ?? emptyImageDraft;
          return { ...now, [personaId]: { ...draft, ...change(draft) } };
        }),
      [],
    ),
  };
}
export type PersonaImagesState = ReturnType<typeof usePersonaImages>;
