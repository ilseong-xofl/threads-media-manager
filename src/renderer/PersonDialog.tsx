import { useEffect, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import { IMAGE_TEXT_LIMIT, PERSON_ROLE_LABELS, type PersonView } from '../shared/persona-images';
import { ImageItemsForm, writingItems } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import {
  ImageChoice,
  ImageGrid,
  ImageSkeleton,
  ImageTabs,
  type ImageTab,
  ImageTextDialog,
  PhotoBox,
  StudioPhoto,
} from './persona-image-parts';
import { personItems } from './persona-image-model';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

const PHOTO_NOTE =
  '올린 사진 속 사람으로 정면 사진을 새로 만듭니다. 얼굴이 가려졌거나 옆모습이어도 됩니다.';
const VIEWS: PersonView[] = ['face', 'profile'];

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
  const { open, run } = images;
  const [tab, setTab] = useState<ImageTab>('ai');
  const [asked, setAsked] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [remaking, setRemaking] = useState<PersonView | null>(null);
  useEffect(() => {
    void open(personaId);
  }, [open, personaId]);
  const { people, personPhoto, jobs } = images.studio(personaId);
  const personJobs = jobs.filter((job) => job.kind === 'person');
  const viewJob = jobs.find((job) => job.kind === 'view');
  const making = asked || personJobs.length > 0 || !!viewJob;
  // While angles are made the person they belong to stays chosen.
  const chosenId = viewJob?.target ?? images.draft(personaId).personId;
  const chosen = people.find((person) => person.id === chosenId);
  const number = (id: string) => people.findIndex((person) => person.id === id) + 1;
  const total = people.length + personJobs.length;
  async function make(action: Parameters<typeof run>[0]) {
    setAsked(true);
    await run(action);
    setAsked(false);
  }
  async function photo(action: Parameters<typeof run>[0]) {
    setImporting(true);
    await run(action);
    setImporting(false);
  }
  const pick = () => void photo(window.threadsMedia.pickImagePhoto({ personaId, use: 'person' }));
  /** The uploaded photo goes; the candidates cost money and stay. */
  function close() {
    if (personPhoto) void run(window.threadsMedia.removeImagePhoto({ personaId, use: 'person' }));
    onClose();
  }
  async function save() {
    if (!chosen) return;
    setSaving(true);
    const saved = await run(
      window.threadsMedia.savePerson({ personaId, candidateId: chosen.id }),
      '인물을 저장했습니다.',
    );
    if (saved) {
      // What was typed goes only once the new description is there to fill the form.
      await images.refresh();
      images.edit(personaId, ({ items }) => ({ personId: null, items: { ...items, person: {} } }));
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
        busy={saving || importing}
        focusInput={false}
        onClose={close}
        onBack={again ? close : undefined}
      >
        <ImageTabs photoLabel="이미지 올리기" tab={tab} onChange={setTab} />
        <div className="image-studio-panes">
          <div className="image-studio-side">
            <div className="image-studio-settings">
              {tab === 'ai' ? (
                <ImageItemsForm
                  kind="person"
                  label="인물 설명"
                  persona={persona}
                  daily={daily}
                  images={images}
                />
              ) : personPhoto ? (
                <section>
                  <div className="persona-image-heading is-form">
                    <h4>올린 사진</h4>
                    <button type="button" disabled={importing} onClick={pick}>
                      {importing ? '가져오는 중…' : '사진 바꾸기'}
                    </button>
                  </div>
                  <div className="persona-image-shot image-studio-source">
                    <StudioPhoto url={personPhoto.url} alt="올린 사진" />
                  </div>
                  <p className="persona-image-note">{PHOTO_NOTE}</p>
                </section>
              ) : (
                <PhotoBox
                  title="＋ 사진 1장 올리기"
                  busy={importing}
                  onPick={pick}
                  onDrop={([file]) =>
                    void photo(
                      window.threadsMedia.addImagePhoto({ personaId, use: 'person', file: file! }),
                    )
                  }
                >
                  사진을 여기에 끌어다 놓거나 눌러서 고르세요.
                  <br />
                  {PHOTO_NOTE}
                </PhotoBox>
              )}
            </div>
            <div className="image-studio-bar image-studio-make">
              <button
                type="button"
                className="image-studio-green"
                disabled={
                  making ||
                  saving ||
                  (tab === 'ai'
                    ? writingItems(daily, persona, 'person')
                    : !personPhoto || importing)
                }
                onClick={() =>
                  void make(
                    window.threadsMedia.makePersonCandidate(
                      tab === 'ai'
                        ? {
                            personaId,
                            items: {
                              ...personItems(persona, images.of(personaId)),
                              ...images.draft(personaId).items.person,
                            },
                          }
                        : { personaId, photo: true },
                    ),
                  )
                }
              >
                {personJobs.length > 0 ? '만드는 중…' : '후보 만들기'}
              </button>
            </div>
          </div>
          <section className="image-studio-results">
            <div className={total > 0 ? 'image-studio-person' : 'image-studio-list'}>
              <div className="image-studio-list">
                <div className="persona-image-heading">
                  <h4>인물 후보</h4>
                  {total > 0 && (
                    <span>
                      {total}명{chosen ? '' : ' · 마음에 드는 사람을 누르세요'}
                    </span>
                  )}
                </div>
                {total === 0 ? (
                  <p>만든 후보가 여기에 쌓입니다.</p>
                ) : (
                  <ImageGrid
                    label="후보"
                    columns={2}
                    first={chosenId}
                    slides={[
                      ...people.map((person) => ({
                        key: person.id,
                        content: (
                          <ImageChoice
                            url={person.url}
                            name={`후보 ${number(person.id)}`}
                            chosen={person === chosen}
                            disabled={saving || (!!viewJob && person !== chosen)}
                            onChoose={() => images.edit(personaId, () => ({ personId: person.id }))}
                          />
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
                              <button
                                type="button"
                                aria-label={`${label} 재생성`}
                                disabled={making || saving}
                                onClick={() => setRemaking(view)}
                              >
                                재생성
                              </button>
                            </div>
                          ) : (
                            <div className="persona-image-slot" />
                          )}
                          <span>{label}</span>
                        </div>
                      );
                    })}
                  </div>
                  {chosen && (!chosen.views.face || !chosen.views.profile) && (
                    <button
                      type="button"
                      className="image-studio-green"
                      disabled={making || saving}
                      onClick={() =>
                        void make(
                          window.threadsMedia.makePersonViews({
                            personaId,
                            candidateId: chosen.id,
                          }),
                        )
                      }
                    >
                      {viewJob ? '만드는 중…' : '다른 각도 만들기'}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="image-studio-bar persona-image-footer">
              <button type="button" disabled={saving || importing} onClick={close}>
                취소
              </button>
              <button
                type="button"
                className="primary"
                disabled={saving || making || !chosen?.views.face || !chosen.views.profile}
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
      {remaking && chosen?.views[remaking] && (
        <ImageTextDialog
          title={`${PERSON_ROLE_LABELS[remaking]} 재생성`}
          label="어떻게 바꿀까요?"
          placeholder="예: 머리를 귀 뒤로 넘김"
          note="비워 두면 AI가 알아서 만듭니다."
          action="재생성"
          limit={IMAGE_TEXT_LIMIT}
          photo={
            <div className="persona-image-shot">
              <StudioPhoto url={chosen.views[remaking]} />
            </div>
          }
          onSubmit={(request) => {
            setRemaking(null);
            void make(
              window.threadsMedia.remakePersonView({
                personaId,
                candidateId: chosen.id,
                view: remaking,
                request,
              }),
            );
          }}
          onClose={() => setRemaking(null)}
        />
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
