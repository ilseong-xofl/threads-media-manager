import { useCallback, useEffect, useRef, useState } from 'react';
import { AI_CANCELLED } from '../shared/ai-work';
import type { ImageResult, ImageStudioView, PersonaImages } from '../shared/persona-images';
import {
  emptyImageDraft,
  emptyImageStudio,
  withShared,
  type ImageDraft,
} from './persona-image-model';
import { useToast } from './toast';
import type { ToastNotice } from './toast-store';

/** Reports an image action result as a toast; returns whether the action succeeded. */
export function reportImageResult(
  result: ImageResult | null,
  notify: (notice: ToastNotice) => void,
  done?: string,
): boolean {
  if (result?.status !== 'ok') {
    if (result?.problem?.code === AI_CANCELLED) return false;
    notify({
      error: true,
      message:
        result?.problem?.message ??
        '이미지 작업 결과를 확인하지 못했습니다. 창을 닫고 열어 주세요.',
    });
    return false;
  }
  if (result.warning) notify({ error: true, message: result.warning });
  if (done) notify({ message: done });
  return true;
}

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
  }, []);
  useEffect(() => window.threadsMedia.onImageStudio(show), [show]);
  /** Runs one action; its failure or warning shows as a toast, and so does `done` when it worked. */
  const run = useCallback(
    async (action: Promise<ImageResult>, done?: string) => {
      const result = await action.catch(() => null);
      return reportImageResult(result, notify, done);
    },
    [notify],
  );
  /** An image was asked for. The layer takes a moment to come up, so the window is held until then. */
  const [making, setMaking] = useState(false);
  /** Has one image made. */
  const make = useCallback(
    async (action: () => Promise<ImageResult>) => {
      setMaking(true);
      await run(action());
      setMaking(false);
    },
    [run],
  );
  /** Reads a persona's studio as a window of it opens; `outfitId` as `getImageStudio` takes it. */
  const open = useCallback(
    (personaId: string, outfitId?: string | null) =>
      run(
        window.threadsMedia
          .getImageStudio({ personaId, ...(outfitId === undefined ? {} : { outfitId }) })
          .then((result) => {
            if (result.studio) show(result.studio);
            return result;
          }),
      ),
    [run, show],
  );
  return {
    saved,
    problem,
    refresh,
    open,
    run,
    make,
    making,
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
