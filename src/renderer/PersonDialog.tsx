import { useEffect, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import { PERSON_ROLE_LABELS, type ImageVia, type PersonView } from '../shared/persona-images';
import { Icon } from './Icon';
import { ImageItemsForm } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import {
  ImageChoice,
  ImageGrid,
  ImageSkeleton,
  MakeButtons,
  PersonDetailDialog,
  StudioPhoto,
} from './persona-image-parts';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

const VIEWS: PersonView[] = ['side', 'face'];

/** 인물 정하기: the one person every image of the persona shows (2026-12-07). */
export function PersonDialog({
  persona,
  daily,
  images,
  again = false,
  onSaved,
  onClose,
}: {
  persona: DailyPersona;
  daily: DailyState;
  images: PersonaImagesState;
  /** Opened from 인물·장소, where leaving goes back to. */
  again?: boolean;
  onSaved(): void;
  onClose(): void;
}) {
  const personaId = persona.id;
  const { open, run, edit } = images;
  const [asked, setAsked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** The candidate [삭제] asks about; it keeps its name once it is gone from the list. */
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  /** The description [정보] shows. */
  const [reading, setReading] = useState<string | null>(null);
  useEffect(() => {
    void open(personaId);
    // The window always opens with an empty form and the first candidate chosen (2026-12-07).
    return () =>
      edit(personaId, ({ items }) => ({ personId: null, items: { ...items, person: {} } }));
  }, [open, edit, personaId]);
  const draft = images.draft(personaId);
  const { people, jobs } = images.studio(personaId);
  const personJobs = jobs.filter((job) => job.kind === 'person');
  const viewJob = jobs.find((job) => job.kind === 'view');
  const making = asked || personJobs.length > 0 || !!viewJob;
  // While angles are made the person they belong to is chosen, and stays so after.
  const viewed = viewJob?.target;
  useEffect(() => {
    if (viewed) edit(personaId, () => ({ personId: viewed }));
  }, [edit, personaId, viewed]);
  const chosenId = viewed ?? draft.personId;
  // The first one until staff press another.
  const chosen = people.find((person) => person.id === chosenId) ?? people[0];
  const number = (id: string) => people.findIndex((person) => person.id === id) + 1;
  const total = people.length + personJobs.length;
  const complete = !!chosen && VIEWS.every((view) => chosen.views[view]);
  async function make(action: Parameters<typeof run>[0]) {
    setAsked(true);
    await run(action);
    setAsked(false);
  }
  async function remove(candidateId: string) {
    setRemoving(true);
    await run(
      window.threadsMedia.deletePersonCandidate({ personaId, candidateId }),
      '후보를 삭제했습니다.',
    );
    setRemoving(false);
    setDeleting(null);
  }
  /** Draws an angle that came out wrong once more. */
  function remake(view: PersonView, via: ImageVia) {
    if (!chosen) return;
    const candidateId = chosen.id;
    void make(window.threadsMedia.remakePersonView({ personaId, via, candidateId, view }));
  }
  async function save() {
    if (!chosen) return;
    setSaving(true);
    const saved = await run(
      window.threadsMedia.savePerson({ personaId, candidateId: chosen.id }),
      '인물을 저장했습니다.',
    );
    if (saved) {
      await images.refresh();
      onSaved();
    } else {
      setSaving(false);
      setConfirming(false);
    }
  }
  return (
    <>
      <ManagedThreadsActionDialog
        title={`${persona.name} · 인물 정하기`}
        className="image-studio"
        busy={saving}
        focusInput={false}
        onClose={onClose}
        onBack={again ? onClose : undefined}
      >
        <div className="image-studio-panes">
          <div className="image-studio-side">
            <div className="image-studio-settings">
              <ImageItemsForm
                kind="person"
                label="인물 설명"
                persona={persona}
                daily={daily}
                images={images}
              />
            </div>
            <div className="image-studio-bar">
              <MakeButtons
                images={images}
                label={personJobs.length > 0 ? '만드는 중…' : '이미지 생성'}
                disabled={making || saving}
                onMake={(via) => {
                  const items = draft.items.person;
                  void make(window.threadsMedia.makePersonCandidate({ personaId, via, items }));
                }}
              />
            </div>
          </div>
          <section className="image-studio-results">
            <div className={total > 0 ? 'image-studio-person' : 'image-studio-list'}>
              <div className="image-studio-list">
                <div className="persona-image-heading">
                  <h4>인물 후보</h4>
                  {total > 0 && <span>{total}명</span>}
                </div>
                {total === 0 ? (
                  <p>만든 후보가 여기에 쌓입니다.</p>
                ) : (
                  <ImageGrid
                    label="후보"
                    columns={2}
                    first={chosen?.id ?? null}
                    slides={[
                      ...people.map((person) => ({
                        key: person.id,
                        content: (
                          <div className="persona-image-candidate">
                            <ImageChoice
                              url={person.url}
                              name={`후보 ${number(person.id)}`}
                              chosen={person === chosen}
                              disabled={saving || (!!viewJob && person !== chosen)}
                              onChoose={() => edit(personaId, () => ({ personId: person.id }))}
                            />
                            <button
                              type="button"
                              className="daily-icon-button is-info"
                              aria-label={`후보 ${number(person.id)} 정보`}
                              title="정보"
                              onClick={() => setReading(person.description)}
                            >
                              <Icon name="notice" />
                            </button>
                            <button
                              type="button"
                              className="daily-icon-button"
                              aria-label={`후보 ${number(person.id)} 삭제`}
                              title="삭제"
                              disabled={saving || viewJob?.target === person.id}
                              onClick={() =>
                                setDeleting({ id: person.id, name: `후보 ${number(person.id)}` })
                              }
                            >
                              <Icon name="trash" />
                            </button>
                          </div>
                        ),
                      })),
                      ...personJobs.map((job) => ({
                        key: job.id,
                        reveal: true,
                        content: <ImageSkeleton />,
                      })),
                    ]}
                  />
                )}
              </div>
              {total > 0 && (
                <div className="image-studio-angles">
                  <div className="persona-image-heading">
                    <h4>다른 각도</h4>
                    <span>{chosen ? `후보 ${number(chosen.id)}` : ''}</span>
                  </div>
                  <div className="persona-image-angles">
                    {VIEWS.map((view) => {
                      const url = chosen?.views[view];
                      const label = PERSON_ROLE_LABELS[view];
                      // A job without an angle makes the ones still missing.
                      const pending = viewJob && (viewJob.view ? viewJob.view === view : !url);
                      return (
                        <div key={view}>
                          {pending ? (
                            <ImageSkeleton />
                          ) : url ? (
                            <div className="persona-image-shot">
                              <StudioPhoto url={url} alt={label} />
                              <div className="persona-image-remake">
                                <button
                                  type="button"
                                  aria-label={`${label} 재생성`}
                                  title="재생성"
                                  disabled={making || saving || images.ways.until !== null}
                                  onClick={() => remake(view, 'subscription')}
                                >
                                  <Icon name="reset" />
                                </button>
                                {images.ways.api && (
                                  <button
                                    type="button"
                                    aria-label={`${label} API 재생성`}
                                    title="API 재생성"
                                    disabled={making || saving}
                                    onClick={() => remake(view, 'api')}
                                  >
                                    <Icon name="reset" />
                                    API
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="persona-image-slot" />
                          )}
                          <span>{label}</span>
                        </div>
                      );
                    })}
                  </div>
                  {chosen && !complete && (
                    <MakeButtons
                      narrow
                      images={images}
                      label={viewJob ? '만드는 중…' : '다른 각도 만들기'}
                      disabled={making || saving}
                      onMake={(via) =>
                        void make(
                          window.threadsMedia.makePersonViews({
                            personaId,
                            via,
                            candidateId: chosen.id,
                          }),
                        )
                      }
                    />
                  )}
                </div>
              )}
            </div>
            <div className="image-studio-bar persona-image-footer">
              <button type="button" disabled={saving} onClick={onClose}>
                취소
              </button>
              <button
                type="button"
                className="primary"
                disabled={saving || making || !complete}
                onClick={() => {
                  if (images.of(personaId)?.person) setConfirming(true);
                  else void save();
                }}
              >
                {saving ? '저장 중…' : '저장'}
              </button>
            </div>
          </section>
        </div>
      </ManagedThreadsActionDialog>
      {reading !== null && (
        <PersonDetailDialog description={reading} onClose={() => setReading(null)} />
      )}
      {deleting && (
        <ManagedThreadsActionDialog
          title="후보 삭제"
          busy={removing}
          confirmation
          onClose={() => setDeleting(null)}
        >
          <div className="managed-threads-confirm-copy">
            <p>
              <strong>{deleting.name}</strong>의 사진을 모두 삭제합니다.
            </p>
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            <button type="button" disabled={removing} onClick={() => setDeleting(null)}>
              취소
            </button>
            <button
              type="button"
              className="managed-threads-danger-primary"
              disabled={removing}
              onClick={() => void remove(deleting.id)}
            >
              {removing ? '삭제하는 중…' : '삭제'}
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
      {confirming && (
        <ManagedThreadsActionDialog
          title="인물 다시 정하기"
          busy={saving}
          confirmation
          onClose={() => setConfirming(false)}
        >
          <div className="managed-threads-confirm-copy">
            <p>
              <strong>{persona.name}</strong> 페르소나의 인물을 고른 사람으로 바꿉니다.
            </p>
            <p>앞으로 만드는 이미지부터 새 인물이 나옵니다. 이미 만든 글의 사진은 그대로입니다.</p>
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            <button type="button" disabled={saving} onClick={() => setConfirming(false)}>
              취소
            </button>
            <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
              {saving ? '저장 중…' : '저장'}
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
    </>
  );
}
