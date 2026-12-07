import { useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import {
  describedItems,
  IMAGE_FIELDS,
  PERSON_ROLE_LABELS,
  PLACE_NAME_LIMIT,
  type PersonaPlace,
} from '../shared/persona-images';
import { Icon } from './Icon';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { ImageTextDialog, StudioPhoto } from './persona-image-parts';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

/** 인물·장소: what is saved for a persona's images (2026-12-07). */
export function PersonaPlacesDialog({
  persona,
  images,
  onPerson,
  onAddPlace,
  onClose,
}: {
  persona: DailyPersona;
  images: PersonaImagesState;
  onPerson(): void;
  onAddPlace(): void;
  onClose(): void;
}) {
  const saved = images.of(persona.id);
  const places = saved?.places ?? [];
  const [asking, setAsking] = useState<{ about: 'rename' | 'delete'; place: PersonaPlace } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const described = describedItems(saved?.person?.description ?? '');
  async function change(action: Parameters<typeof images.run>[0], done: string) {
    setBusy(true);
    const changed = await images.run(action, done);
    if (changed) {
      await images.refresh();
      setAsking(null);
    }
    setBusy(false);
  }
  return (
    <>
      <ManagedThreadsActionDialog
        title={`${persona.name} · 인물·장소`}
        className="persona-image-dialog"
        busy={busy}
        focusInput={false}
        onClose={onClose}
        footer={
          <div className="persona-image-footer">
            <button type="button" disabled={busy} onClick={onClose}>
              닫기
            </button>
          </div>
        }
      >
        <div className="persona-image-body">
          {images.problem && (
            <p className="persona-image-problem" role="status">
              {images.problem}
              <button type="button" onClick={() => void images.refresh()}>
                새로고침
              </button>
            </p>
          )}
          <section>
            <div className="persona-image-heading is-actions">
              <h4>인물</h4>
              <button type="button" onClick={() => setReading(true)}>
                상세보기
              </button>
              <button type="button" onClick={onPerson}>
                인물 다시 정하기
              </button>
            </div>
            <div className="persona-image-angles is-saved">
              {saved?.person?.photos.map(({ role, url }) => (
                <div key={role}>
                  <div className="persona-image-shot">
                    <StudioPhoto url={url} alt={PERSON_ROLE_LABELS[role]} />
                  </div>
                  <span>{PERSON_ROLE_LABELS[role]}</span>
                </div>
              ))}
            </div>
          </section>
          <section>
            <div className="persona-image-heading">
              <h4>장소</h4>
            </div>
            <div className="persona-image-places">
              {places.map((place) => (
                <div key={place.id} className="persona-image-place">
                  <div className="persona-image-shot is-tall">
                    <StudioPhoto url={place.url} />
                  </div>
                  <div>
                    <strong title={place.name}>{place.name}</strong>
                    <button
                      type="button"
                      className="daily-icon-button"
                      aria-label={`${place.name} 이름 바꾸기`}
                      title="이름 바꾸기"
                      onClick={() => setAsking({ about: 'rename', place })}
                    >
                      <Icon name="edit" />
                    </button>
                    <button
                      type="button"
                      className="daily-icon-button"
                      aria-label={`${place.name} 삭제`}
                      title="삭제"
                      onClick={() => setAsking({ about: 'delete', place })}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                </div>
              ))}
              <button type="button" className="persona-image-box" onClick={onAddPlace}>
                ＋ 장소 추가
              </button>
            </div>
          </section>
        </div>
      </ManagedThreadsActionDialog>
      {reading && (
        <ManagedThreadsActionDialog
          title="인물 설명"
          busy={false}
          focusInput={false}
          onClose={() => setReading(false)}
        >
          <div className="daily-fields persona-image-fields">
            {IMAGE_FIELDS.person.map(
              ({ key, label }) =>
                described[key] && (
                  <div key={key} className="daily-field">
                    <span className="daily-field-name">{label}:</span>
                    <span>{described[key]}</span>
                  </div>
                ),
            )}
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            <button type="button" onClick={() => setReading(false)}>
              닫기
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
      {asking?.about === 'rename' && (
        <ImageTextDialog
          title="장소 이름 바꾸기"
          label="장소 이름"
          placeholder="예: 안방 문 앞"
          action="저장"
          initial={asking.place.name}
          limit={PLACE_NAME_LIMIT}
          required
          busy={busy}
          onSubmit={(name) =>
            void change(
              window.threadsMedia.renamePlace({
                personaId: persona.id,
                placeId: asking.place.id,
                name,
              }),
              '장소 이름을 바꿨습니다.',
            )
          }
          onClose={() => setAsking(null)}
        />
      )}
      {asking?.about === 'delete' && (
        <ManagedThreadsActionDialog
          title="장소 삭제"
          busy={busy}
          confirmation
          onClose={() => setAsking(null)}
        >
          <div className="managed-threads-confirm-copy">
            <p>
              <strong>{asking.place.name}</strong> 장소를 삭제합니다. 이미 만든 글의 사진은
              그대로입니다.
            </p>
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            <button type="button" disabled={busy} onClick={() => setAsking(null)}>
              취소
            </button>
            <button
              type="button"
              className="managed-threads-danger-primary"
              disabled={busy}
              onClick={() =>
                void change(
                  window.threadsMedia.deletePlace({
                    personaId: persona.id,
                    placeId: asking.place.id,
                  }),
                  '장소를 삭제했습니다.',
                )
              }
            >
              {busy ? '삭제하는 중…' : '삭제'}
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
    </>
  );
}
