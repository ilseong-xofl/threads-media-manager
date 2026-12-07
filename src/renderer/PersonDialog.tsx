import { useEffect, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import {
  IMAGE_TEXT_LIMIT,
  imageFields,
  PERSON_ROLE_LABELS,
  type PersonConcept,
  type PersonView,
} from '../shared/persona-images';
import { ImageItemsForm, writingItems } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import {
  ImageChoice,
  ImageGrid,
  ImageSkeleton,
  ImageTabs,
  type ImageTab,
  ImageTextDialog,
  MakeButtons,
  PhotoBox,
  StudioPhoto,
} from './persona-image-parts';
import { personItems } from './persona-image-model';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

const CONCEPTS: Record<PersonConcept, { name: string; text: string; photoNote: string }> = {
  air: {
    name: '항공샷',
    text: '위에서 내려찍어요. 얼굴은 안 나와요.',
    photoNote: '올린 사진 속 사람으로 항공샷을 새로 만듭니다. 얼굴이 안 나온 사진도 됩니다.',
  },
  full: {
    name: '전신샷',
    text: '머리부터 발끝까지 나와요. 얼굴은 가릴 수 있어요.',
    photoNote:
      '올린 사진 속 사람으로 정면 사진을 새로 만듭니다. 얼굴이 가려졌거나 옆모습이어도 됩니다.',
  },
};
const VIEWS: PersonView[] = ['side', 'back'];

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
  const draft = images.draft(personaId);
  const concept = draft.concept ?? images.of(personaId)?.person?.concept ?? 'air';
  const air = concept === 'air';
  const { photoNote } = CONCEPTS[concept];
  const { people: all, personPhoto, jobs } = images.studio(personaId);
  // Each concept shows its own candidates; whatever is being made holds up both.
  const people = all.filter((person) => person.concept === concept);
  const personJobs = jobs.filter((job) => job.kind === 'person' && job.concept === concept);
  const making = asked || jobs.some((job) => job.kind === 'person' || job.kind === 'view');
  const viewJob = air ? undefined : jobs.find((job) => job.kind === 'view');
  // While angles are made the person they belong to stays chosen.
  const chosenId = viewJob?.target ?? draft.personId;
  const chosen = people.find((person) => person.id === chosenId);
  const number = (id: string) => people.findIndex((person) => person.id === id) + 1;
  const total = people.length + personJobs.length;
  const complete = !!chosen && (air || VIEWS.every((view) => chosen.views[view]));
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
  /** The uploaded photo goes; the candidates stay. */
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
      images.edit(personaId, ({ items }) => ({
        concept: null,
        personId: null,
        items: { ...items, person: {} },
      }));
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
              <section>
                <div className="persona-image-heading">
                  <h4>컨셉</h4>
                </div>
                <div className="image-studio-concepts" role="radiogroup" aria-label="컨셉">
                  {(Object.keys(CONCEPTS) as PersonConcept[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      className="image-studio-concept"
                      aria-checked={concept === id}
                      disabled={saving || writingItems(daily, persona, 'person')}
                      onClick={() => images.edit(personaId, () => ({ concept: id }))}
                    >
                      <b>{CONCEPTS[id].name}</b>
                      {CONCEPTS[id].text}
                    </button>
                  ))}
                </div>
              </section>
              {tab === 'ai' ? (
                <ImageItemsForm
                  key={concept}
                  kind="person"
                  label="인물 설명"
                  concept={concept}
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
                  <p className="persona-image-note">{photoNote}</p>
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
                  {photoNote}
                </PhotoBox>
              )}
            </div>
            <div className="image-studio-bar">
              <MakeButtons
                images={images}
                label={jobs.some((job) => job.kind === 'person') ? '만드는 중…' : '후보 만들기'}
                disabled={
                  making ||
                  saving ||
                  (tab === 'ai'
                    ? writingItems(daily, persona, 'person')
                    : !personPhoto || importing)
                }
                onMake={(via) => {
                  const start = { personaId, via, concept };
                  const values = {
                    ...personItems(persona, images.of(personaId)),
                    ...draft.items.person,
                  };
                  const items = Object.fromEntries(
                    imageFields('person', concept).map(({ key }) => [key, values[key] ?? '']),
                  );
                  void make(
                    window.threadsMedia.makePersonCandidate(
                      tab === 'ai' ? { ...start, items } : { ...start, photo: true },
                    ),
                  );
                }}
              />
            </div>
          </div>
          <section className="image-studio-results">
            <div className={total > 0 && !air ? 'image-studio-person' : 'image-studio-list'}>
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
                    key={concept}
                    columns={air ? 3 : 2}
                    first={chosenId}
                    slides={[
                      ...people.map((person) => ({
                        key: person.id,
                        content: (
                          <ImageChoice
                            tall={air}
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
                        content: <ImageSkeleton tall={air} />,
                      })),
                    ]}
                  />
                )}
              </div>
              {total > 0 && !air && (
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
              <button type="button" disabled={saving || importing} onClick={close}>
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
          images={images}
          onSubmit={(request, via) => {
            setRemaking(null);
            void make(
              window.threadsMedia.remakePersonView({
                personaId,
                via,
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
