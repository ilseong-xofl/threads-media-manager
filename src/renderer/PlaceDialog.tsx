import { useEffect, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import { describedItems, PLACE_NAME_LIMIT, type ImageVia } from '../shared/persona-images';
import { ImageItemsForm } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import {
  CandidateCard,
  CandidateDeleteDialog,
  ImageDetailDialog,
  ImageGrid,
  ImageSkeleton,
  MakeButtons,
} from './persona-image-parts';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

/** 장소 추가: a spot the persona's images are taken at again and again (2026-12-07). */
export function PlaceDialog({
  persona,
  daily,
  images,
  onSaved,
  onClose,
}: {
  persona: DailyPersona;
  daily: DailyState;
  images: PersonaImagesState;
  onSaved(): void;
  /** [취소]: back to the window this one was opened from. */
  onClose(): void;
}) {
  const personaId = persona.id;
  const { open, run, edit } = images;
  const [asked, setAsked] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The candidate [인물 포함] is on for; any other one chosen shows without the person. */
  const [personIn, setPersonIn] = useState<string | null>(null);
  /** The candidate [삭제] asks about; it keeps its name once it is gone from the list. */
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  /** The description [정보] shows. */
  const [reading, setReading] = useState<string | null>(null);
  useEffect(() => {
    void open(personaId);
    // The window always opens with an empty form and the first candidate chosen (2026-12-07).
    return () =>
      edit(personaId, ({ items }) => ({
        placeId: null,
        placeName: null,
        items: { ...items, place: {} },
      }));
  }, [open, edit, personaId]);
  const { places, jobs } = images.studio(personaId);
  const { until, api } = images.ways;
  const { placeId, placeName, items } = images.draft(personaId);
  const placeJobs = jobs.filter((job) => job.kind === 'place');
  const making = asked || placeJobs.length > 0;
  const composing = (id: string) => jobs.some((job) => job.kind === 'preview' && job.target === id);
  // The first one until staff press another.
  const chosen = places.find((place) => place.id === placeId) ?? places[0];
  const withPerson = !!chosen && personIn === chosen.id;
  const total = places.length + placeJobs.length;
  const name = !chosen
    ? ''
    : placeName?.id === chosen.id
      ? placeName.name
      : [...(describedItems('place', chosen.description).place ?? '')]
          .slice(0, PLACE_NAME_LIMIT)
          .join('');

  /** Puts the person into a candidate; the box goes off again when that does not work. */
  async function preview(candidateId: string, via: ImageVia = 'subscription') {
    setPersonIn(candidateId);
    const made = await run(window.threadsMedia.previewPlace({ personaId, via, candidateId }));
    if (!made) setPersonIn((now) => (now === candidateId ? null : now));
  }
  async function save() {
    if (!chosen) return;
    setSaving(true);
    const saved = await run(
      window.threadsMedia.savePlace({ personaId, name: name.trim(), candidateId: chosen.id }),
      '장소를 저장했습니다.',
    );
    if (!saved) {
      setSaving(false);
      return;
    }
    await images.refresh();
    onSaved();
  }
  return (
    <>
      <ManagedThreadsActionDialog
        title={`${persona.name} · 장소 추가`}
        className="image-studio"
        busy={saving}
        focusInput={false}
        onClose={onClose}
        onBack={onClose}
      >
        <div className="image-studio-panes">
          <div className="image-studio-side">
            <div className="image-studio-settings">
              <ImageItemsForm
                kind="place"
                label="장소 설명"
                persona={persona}
                daily={daily}
                images={images}
              />
            </div>
            <div className="image-studio-bar">
              <MakeButtons
                images={images}
                label={making ? '만드는 중…' : '이미지 생성'}
                disabled={making || saving}
                onMake={(via) => {
                  setAsked(true);
                  void run(
                    window.threadsMedia.makePlaceCandidate({ personaId, via, items: items.place }),
                  ).then(() => setAsked(false));
                }}
              />
            </div>
          </div>
          <section className="image-studio-results">
            <div className="image-studio-list">
              <div className="persona-image-heading">
                <h4>장소 후보</h4>
                {total > 0 && <span>{total}곳</span>}
                {chosen && (
                  <label className="persona-image-check">
                    <input
                      type="checkbox"
                      checked={withPerson}
                      disabled={saving || (until !== null && !withPerson && !chosen.preview)}
                      onChange={(event) => {
                        if (event.target.checked) void preview(chosen.id);
                        else setPersonIn(null);
                      }}
                    />
                    인물 포함
                  </label>
                )}
                {chosen && !chosen.preview && api && (
                  <button
                    type="button"
                    disabled={saving || composing(chosen.id)}
                    onClick={() => void preview(chosen.id, 'api')}
                  >
                    API로 인물 포함하기
                  </button>
                )}
              </div>
              {total === 0 ? (
                <p>만든 후보가 여기에 쌓입니다.</p>
              ) : (
                <ImageGrid
                  label="후보"
                  first={chosen?.id ?? null}
                  slides={[
                    ...places.map((place, index) => {
                      const name = `후보 ${index + 1}`;
                      const on = place === chosen;
                      const shown = on && withPerson;
                      return {
                        key: place.id,
                        content: (
                          <CandidateCard
                            tall
                            url={(shown && place.preview) || place.url}
                            name={name}
                            note={shown && !place.preview ? '인물 합성 중…' : undefined}
                            chosen={on}
                            disabled={saving}
                            fixed={saving || composing(place.id)}
                            onChoose={() => {
                              if (on) return;
                              edit(personaId, () => ({ placeId: place.id, placeName: null }));
                              if (withPerson) void preview(place.id);
                            }}
                            onInfo={() => setReading(place.description)}
                            onDelete={() => setDeleting({ id: place.id, name })}
                          />
                        ),
                      };
                    }),
                    ...placeJobs.map((job) => ({
                      key: job.id,
                      reveal: true,
                      content: <ImageSkeleton tall />,
                    })),
                  ]}
                />
              )}
            </div>
            <div className="image-studio-bar persona-image-footer">
              {chosen && (
                <label>
                  장소 이름
                  <input
                    className="persona-image-text"
                    value={name}
                    maxLength={PLACE_NAME_LIMIT}
                    autoComplete="off"
                    placeholder="예: 안방 문 앞"
                    disabled={saving}
                    onChange={(event) => {
                      const { value } = event.target;
                      edit(personaId, () => ({ placeName: { id: chosen.id, name: value } }));
                    }}
                  />
                </label>
              )}
              <button type="button" disabled={saving} onClick={onClose}>
                취소
              </button>
              <button
                type="button"
                className="primary"
                disabled={saving || !chosen || !name.trim()}
                onClick={() => void save()}
              >
                {saving ? '저장 중…' : '저장'}
              </button>
            </div>
          </section>
        </div>
      </ManagedThreadsActionDialog>
      {reading !== null && (
        <ImageDetailDialog kind="place" description={reading} onClose={() => setReading(null)} />
      )}
      {deleting && (
        <CandidateDeleteDialog
          name={deleting.name}
          onDelete={() =>
            run(
              window.threadsMedia.deletePlaceCandidate({ personaId, candidateId: deleting.id }),
              '후보를 삭제했습니다.',
            )
          }
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
