import { useEffect, useState } from 'react';
import { DAILY_MEDIA_LIMIT, type DailyPersona } from '../shared/daily';
import {
  FACE_HIDES,
  IMAGE_JOB_LIMIT,
  IMAGE_SHOTS,
  IMAGE_TEXT_LIMIT,
  type FaceHide,
  type ImageShot,
  type PostImage,
} from '../shared/persona-images';
import { Icon } from './Icon';
import { ImageItemsForm } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { FLOORS } from './persona-image-model';
import {
  CandidateCard,
  CandidateDeleteDialog,
  ImageDetailDialog,
  ImageGrid,
  ImageSkeleton,
  ImageZoomDialog,
  MakeButtons,
  RemakeButtons,
  StudioPhoto,
} from './persona-image-parts';
import { useToast } from './toast';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

const SHOT_TEXTS: Record<ImageShot, string> = {
  full: '머리부터 발끝까지 나와요.',
  air: '위에서 내려찍어요. 얼굴은 안 나와요.',
};

/** 이미지 생성: the images made for a persona's posts, and drafts from them (2026-12-07). */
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
  const [drafting, setDrafting] = useState(false);
  /** [포즈 변경] was just pressed here; the jobs tell it a moment later. */
  const [asking, setAsking] = useState(false);
  /** The drafts made since the window opened. */
  const [drafted, setDrafted] = useState(0);
  /** The image [삭제] asks about; it keeps its name once it is gone from the list. */
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  /** The description [정보] shows. */
  const [reading, setReading] = useState<string | null>(null);
  /** The photo [확대] shows. */
  const [zoomed, setZoomed] = useState<{ url: string; name: string } | null>(null);
  useEffect(() => {
    void open(personaId);
  }, [open, personaId]);
  const { images: made, jobs } = images.studio(personaId);
  const making = jobs.filter((job) => job.kind === 'image');
  const total = made.length + making.length;
  const draft = images.draft(personaId);
  const { shot, hide, hideText, spotText, floor, floorText } = draft;
  const places = images.of(personaId)?.places ?? [];
  const spot = places.find((place) => place.id === draft.spotId);
  const attached = new Set(daily.view.posts.flatMap((post) => post.media.map(({ id }) => id)));
  const inUse = (mediaId?: string) => mediaId !== undefined && attached.has(mediaId);
  const free = made.filter((image) => !inUse(image.mediaId));
  const used = made.filter((image) => inUse(image.mediaId));
  const picks = draft.picks.filter((id) => free.some((image) => image.id === id));
  const full = images.running >= IMAGE_JOB_LIMIT;
  // One new pose at a time, with nothing else made or deleted meanwhile (2026-12-08).
  const posing = asking || making.some((job) => job.target !== null);
  const wait = posing
    ? '포즈를 바꾸는 중입니다. 끝나면 누를 수 있습니다.'
    : full
      ? `이미지는 한 번에 ${IMAGE_JOB_LIMIT}장까지 만듭니다. 만드는 중인 이미지가 끝나면 누를 수 있습니다.`
      : undefined;

  const pick = (next: string[]) => images.edit(personaId, () => ({ picks: next }));
  function choose(id: string) {
    if (picks.includes(id)) pick(picks.filter((picked) => picked !== id));
    else if (picks.length < DAILY_MEDIA_LIMIT) pick([...picks, id]);
    else
      notify({
        error: true,
        message: `한 글에는 사진을 ${DAILY_MEDIA_LIMIT}장까지 올릴 수 있습니다.`,
      });
  }
  async function createDraft() {
    setDrafting(true);
    if (await daily.createImageDraft(personaId, picks)) {
      pick([]);
      setDrafted((count) => count + 1);
      notify({ message: `사진 ${picks.length}장이 첨부된 초안을 만들었습니다.` });
    }
    setDrafting(false);
  }
  /** One made image; the ones in use are numbered on, behind the others (2026-12-08). */
  const slide = ({ id, url, description }: PostImage, index: number, isUsed: boolean) => {
    const name = `이미지 ${index + 1}`;
    return {
      key: id,
      content: (
        <CandidateCard
          tall
          url={url}
          name={name}
          chosen={picks.includes(id)}
          order={picks.indexOf(id) + 1}
          used={isUsed}
          disabled={drafting}
          fixed={drafting || posing}
          onChoose={() => choose(id)}
          onInfo={() => setReading(description)}
          onZoom={() => setZoomed({ url, name })}
          onDelete={() => setDeleting({ id, name })}
        >
          <RemakeButtons
            images={images}
            name={name}
            action="포즈 변경"
            disabled={full || posing || drafting}
            wait={wait}
            onMake={(via) => {
              setAsking(true);
              void run(
                window.threadsMedia.changeImagePose({ personaId, via, imageId: id }),
              ).finally(() => setAsking(false));
            }}
          />
        </CandidateCard>
      ),
    };
  };
  return (
    <>
      <ManagedThreadsActionDialog
        title={`${persona.name} · 이미지 생성`}
        className="image-studio"
        busy={drafting}
        focusInput={false}
        onClose={onClose}
      >
        <div className="image-studio-panes">
          <div className="image-studio-side">
            <div className="image-studio-settings">
              <section>
                <div className="persona-image-heading">
                  <h4>찍는 방식</h4>
                </div>
                <div className="image-studio-shots" role="radiogroup" aria-label="찍는 방식">
                  {(Object.keys(IMAGE_SHOTS) as ImageShot[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      className="image-studio-shot"
                      aria-checked={shot === id}
                      onClick={() => images.edit(personaId, () => ({ shot: id }))}
                    >
                      <b>{IMAGE_SHOTS[id]}</b>
                      {SHOT_TEXTS[id]}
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
                    <div className="image-studio-hides" role="radiogroup" aria-label="얼굴 가리기">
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
                images={images}
              />
            </div>
            <div className="image-studio-bar">
              <MakeButtons
                images={images}
                label="이미지 생성"
                disabled={full || posing}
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
          </div>
          <section className="image-studio-results">
            <div className="image-studio-list">
              <div className="persona-image-heading">
                <h4>만든 이미지</h4>
                {total > 0 && (
                  <span>
                    {total}장{picks.length ? '' : ' · 게시글에 올릴 사진을 누르세요'}
                  </span>
                )}
              </div>
              {total === 0 ? (
                <p>만든 이미지가 여기에 쌓입니다.</p>
              ) : (
                <ImageGrid
                  label="이미지"
                  multiple
                  first={picks[0] ?? null}
                  top={drafted}
                  slides={[
                    ...free.map((image, index) => slide(image, index, false)),
                    ...making.map((job) => ({
                      key: job.id,
                      reveal: true,
                      content: <ImageSkeleton tall />,
                    })),
                    ...used.map((image, index) => slide(image, free.length + index, true)),
                  ]}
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
      </ManagedThreadsActionDialog>
      {reading !== null && (
        <ImageDetailDialog kind="image" description={reading} onClose={() => setReading(null)} />
      )}
      {zoomed && <ImageZoomDialog {...zoomed} onClose={() => setZoomed(null)} />}
      {deleting && (
        <CandidateDeleteDialog
          title="이미지 삭제"
          trash
          name={deleting.name}
          onDelete={() =>
            run(
              window.threadsMedia.deleteImage({ personaId, imageId: deleting.id }),
              '이미지를 휴지통으로 옮겼습니다.',
            )
          }
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
