import { useEffect, useState } from 'react';
import { DAILY_MEDIA_LIMIT, type DailyPersona } from '../shared/daily';
import {
  FACE_HIDES,
  IMAGE_JOB_LIMIT,
  IMAGE_TEXT_LIMIT,
  type FaceHide,
  type ImageShelf,
  type ImageShot,
  type PostImage,
} from '../shared/persona-images';
import { Icon } from './Icon';
import { ImageItemsForm, writingItems } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { FLOORS, shelfSlides } from './persona-image-model';
import {
  ImageChoice,
  ImageGrid,
  ImageSkeleton,
  ImageTabs,
  ImageTextDialog,
  MakeButtons,
  PhotoBox,
  StudioPhoto,
} from './persona-image-parts';
import { useToast } from './toast';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

const SHOTS: Record<ImageShot, { name: string; text: string }> = {
  full: { name: '전신샷', text: '머리부터 발끝까지 나와요.' },
  air: { name: '항공샷', text: '위에서 내려찍어요. 얼굴은 안 나와요.' },
};

/** 이미지 생성: the images of a persona's posts, made or loaded, and drafts from them (2026-12-07). */
export function PostImagesDialog({
  persona,
  daily,
  images,
  onAddPlace,
  onClose,
}: {
  persona: DailyPersona;
  daily: DailyState;
  images: PersonaImagesState;
  onAddPlace(): void;
  onClose(): void;
}) {
  const notify = useToast();
  const personaId = persona.id;
  const { open, run } = images;
  const [tab, setTab] = useState<ImageShelf>('ai');
  const [importing, setImporting] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [posing, setPosing] = useState<PostImage | null>(null);
  useEffect(() => {
    void open(personaId);
  }, [open, personaId]);
  const studio = images.studio(personaId);
  const draft = images.draft(personaId);
  const { shot, hide, hideText, spotText, floor, floorText } = draft;
  const places = images.of(personaId)?.places ?? [];
  const spot = places.find((place) => place.id === draft.spotId);
  const shelf = studio.images[tab];
  const slides = shelfSlides(studio, tab);
  const picks = draft.picks[tab].filter((id) => shelf.some((image) => image.id === id));
  const full = images.running >= IMAGE_JOB_LIMIT;
  const wait = full
    ? `이미지는 한 번에 ${IMAGE_JOB_LIMIT}장까지 만듭니다. 만드는 중인 이미지가 끝나면 누를 수 있습니다.`
    : undefined;

  const pick = (next: string[]) =>
    images.edit(personaId, ({ picks: now }) => ({ picks: { ...now, [tab]: next } }));
  function choose(id: string) {
    if (picks.includes(id)) pick(picks.filter((picked) => picked !== id));
    else if (picks.length < DAILY_MEDIA_LIMIT) pick([...picks, id]);
    else
      notify({
        error: true,
        message: `한 글에는 사진을 ${DAILY_MEDIA_LIMIT}장까지 올릴 수 있습니다.`,
      });
  }
  async function load(action: Parameters<typeof run>[0]) {
    setImporting(true);
    await run(action);
    setImporting(false);
  }
  async function createDraft() {
    setDrafting(true);
    if (await daily.createImageDraft(personaId, tab, picks)) {
      pick([]);
      notify({ message: `사진 ${picks.length}장이 첨부된 초안을 만들었습니다.` });
    }
    setDrafting(false);
  }
  return (
    <ManagedThreadsActionDialog
      title={`${persona.name} · 이미지 생성`}
      className="image-studio"
      busy={drafting}
      focusInput={false}
      onClose={onClose}
    >
      <ImageTabs photoLabel="이미지 불러오기" tab={tab} onChange={setTab} />
      <div className="image-studio-panes">
        <div className="image-studio-side">
          {tab === 'ai' ? (
            <>
              <div className="image-studio-settings">
                <section>
                  <div className="persona-image-heading">
                    <h4>찍는 방식</h4>
                  </div>
                  <div className="image-studio-shots" role="radiogroup" aria-label="찍는 방식">
                    {(Object.keys(SHOTS) as ImageShot[]).map((id) => (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        className="image-studio-shot"
                        aria-checked={shot === id}
                        disabled={writingItems(daily, persona, 'image')}
                        onClick={() => images.edit(personaId, () => ({ shot: id }))}
                      >
                        <b>{SHOTS[id].name}</b>
                        {SHOTS[id].text}
                      </button>
                    ))}
                  </div>
                </section>
                {shot === 'air' ? (
                  <section>
                    <div className="persona-image-heading is-form">
                      <h4>바닥</h4>
                    </div>
                    <div className="image-studio-places" role="group" aria-label="바닥">
                      {FLOORS.map(({ name, url }) => (
                        <button
                          key={name}
                          type="button"
                          className="image-studio-option"
                          aria-pressed={floor === name}
                          onClick={() => images.edit(personaId, () => ({ floor: name }))}
                        >
                          <span>
                            <img src={url} alt="" draggable={false} />
                          </span>
                          <b>{name}</b>
                        </button>
                      ))}
                      <button
                        type="button"
                        className="image-studio-option"
                        aria-pressed={floor === null}
                        onClick={() => images.edit(personaId, () => ({ floor: null }))}
                      >
                        <span>
                          <Icon name="edit" />
                        </span>
                        <b>직접 입력</b>
                      </button>
                    </div>
                    {floor === null && (
                      <input
                        className="persona-image-text"
                        aria-label="바닥 직접 입력"
                        value={floorText}
                        maxLength={IMAGE_TEXT_LIMIT}
                        autoComplete="off"
                        placeholder="예: 낙엽이 깔린 산책로"
                        onChange={(event) => {
                          const { value } = event.target;
                          images.edit(personaId, () => ({ floorText: value }));
                        }}
                      />
                    )}
                  </section>
                ) : (
                  <>
                    <section>
                      <div className="persona-image-heading is-form">
                        <h4>장소</h4>
                        <button type="button" onClick={onAddPlace}>
                          <Icon name="plus" />
                          장소 추가
                        </button>
                      </div>
                      <div className="image-studio-places" role="group" aria-label="장소">
                        <button
                          type="button"
                          className="image-studio-option"
                          aria-pressed={!spot}
                          onClick={() => images.edit(personaId, () => ({ spotId: null }))}
                        >
                          <span>
                            <Icon name="edit" />
                          </span>
                          <b>직접 입력</b>
                        </button>
                        {places.map((place) => (
                          <button
                            key={place.id}
                            type="button"
                            className="image-studio-option"
                            aria-pressed={place === spot}
                            title={place.name}
                            onClick={() => images.edit(personaId, () => ({ spotId: place.id }))}
                          >
                            <span>
                              <StudioPhoto url={place.url} />
                            </span>
                            <b>{place.name}</b>
                          </button>
                        ))}
                      </div>
                      {!spot && (
                        <input
                          className="persona-image-text"
                          aria-label="장소 직접 입력"
                          value={spotText}
                          maxLength={IMAGE_TEXT_LIMIT}
                          autoComplete="off"
                          placeholder="예: 커피숍 밖 테라스"
                          onChange={(event) => {
                            const { value } = event.target;
                            images.edit(personaId, () => ({ spotText: value }));
                          }}
                        />
                      )}
                    </section>
                    <section>
                      <div className="persona-image-heading">
                        <h4>얼굴 가리기</h4>
                      </div>
                      <div
                        className="image-studio-hides"
                        role="radiogroup"
                        aria-label="얼굴 가리기"
                      >
                        {(Object.keys(FACE_HIDES) as FaceHide[]).map((id) => (
                          <button
                            key={id}
                            type="button"
                            role="radio"
                            className="image-studio-option"
                            aria-checked={hide === id}
                            onClick={() => images.edit(personaId, () => ({ hide: id }))}
                          >
                            {FACE_HIDES[id]}
                          </button>
                        ))}
                      </div>
                      {hide === 'own' && (
                        <input
                          className="persona-image-text"
                          aria-label="얼굴 가리는 방법"
                          value={hideText}
                          maxLength={IMAGE_TEXT_LIMIT}
                          autoComplete="off"
                          placeholder="예: 꽃다발로 얼굴을 가림"
                          onChange={(event) => {
                            const { value } = event.target;
                            images.edit(personaId, () => ({ hideText: value }));
                          }}
                        />
                      )}
                    </section>
                  </>
                )}
                <ImageItemsForm
                  kind="image"
                  label="이미지 설명"
                  shot={shot}
                  persona={persona}
                  daily={daily}
                  images={images}
                />
              </div>
              <div className="image-studio-bar">
                <MakeButtons
                  images={images}
                  label="이미지 만들기"
                  disabled={full || writingItems(daily, persona, 'image')}
                  title={wait}
                  onMake={(via) =>
                    void run(
                      window.threadsMedia.makeImage({
                        personaId,
                        via,
                        items: draft.items.image,
                        ...(shot === 'air'
                          ? { shot, ground: floor ?? floorText }
                          : {
                              shot,
                              place: spot ? { id: spot.id } : { text: spotText },
                              hide,
                              hideText,
                            }),
                      }),
                    )
                  }
                />
              </div>
            </>
          ) : (
            <div className="image-studio-settings">
              <PhotoBox
                title="＋ 이미지 불러오기"
                busy={importing}
                multiple
                onPick={() =>
                  void load(window.threadsMedia.pickImages({ personaId, name: persona.name }))
                }
                onDrop={(files) => void load(window.threadsMedia.addImages({ personaId, files }))}
              >
                이미지를 여기에 끌어다 놓거나 눌러서 고르세요. 여러 장도 됩니다.
              </PhotoBox>
            </div>
          )}
        </div>
        <section className="image-studio-results">
          <div className="image-studio-list">
            <div className="persona-image-heading">
              <h4>{tab === 'ai' ? '만든 이미지' : '불러온 이미지'}</h4>
              {slides.length > 0 && (
                <span>
                  {slides.length}장{picks.length ? '' : ' · 게시글에 올릴 사진을 누르세요'}
                </span>
              )}
            </div>
            {slides.length === 0 ? (
              <p>{tab === 'ai' ? '만든' : '불러온'} 이미지가 여기에 쌓입니다.</p>
            ) : (
              <ImageGrid
                key={tab}
                label="이미지"
                multiple
                first={picks[0] ?? null}
                slides={slides.map((slide, index) => ({
                  key: slide.id,
                  reveal: !slide.image || slide.image.loaded,
                  content: slide.image ? (
                    <>
                      <ImageChoice
                        tall
                        url={slide.image.url}
                        name={`이미지 ${index + 1}`}
                        chosen={picks.includes(slide.id)}
                        order={picks.indexOf(slide.id) + 1}
                        disabled={drafting}
                        onChoose={() => choose(slide.id)}
                      />
                      <div className="persona-image-actions">
                        <button
                          type="button"
                          aria-label={`이미지 ${index + 1} 포즈 변경`}
                          disabled={full || drafting}
                          title={wait}
                          onClick={() => setPosing(slide.image)}
                        >
                          포즈 변경
                        </button>
                        {!slide.image.loaded && (
                          <button
                            type="button"
                            aria-label={`이미지 ${index + 1} 저장`}
                            disabled={drafting}
                            onClick={() =>
                              void run(
                                window.threadsMedia.saveImage({
                                  personaId,
                                  imageId: slide.id,
                                  name: persona.name,
                                }),
                                '이미지를 저장했습니다.',
                              )
                            }
                          >
                            저장
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <ImageSkeleton tall />
                  ),
                }))}
              />
            )}
          </div>
          <div className="image-studio-bar persona-image-footer">
            <span>{picks.length > 0 && `고른 사진 ${picks.length}장`}</span>
            <button type="button" disabled={drafting} onClick={onClose}>
              닫기
            </button>
            <button
              type="button"
              className="primary"
              disabled={drafting || daily.busy || picks.length === 0}
              onClick={() => void createDraft()}
            >
              {drafting ? '만드는 중…' : '초안 만들기'}
            </button>
          </div>
        </section>
      </div>
      {posing && (
        <ImageTextDialog
          title="포즈 변경"
          label="어떤 포즈로 바꿀까요?"
          placeholder="예: 한 손을 주머니에 넣음"
          note="비워 두면 AI가 지금과 다른 포즈로 그립니다."
          action="이미지 만들기"
          photo={
            <div className="persona-image-shot is-tall">
              <StudioPhoto url={posing.url} />
            </div>
          }
          limit={IMAGE_TEXT_LIMIT}
          images={images}
          onSubmit={(pose, via) => {
            setPosing(null);
            void run(
              window.threadsMedia.changeImagePose({ personaId, via, imageId: posing.id, pose }),
            );
          }}
          onClose={() => setPosing(null)}
        />
      )}
    </ManagedThreadsActionDialog>
  );
}
