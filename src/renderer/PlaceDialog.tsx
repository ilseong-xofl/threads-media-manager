import { useEffect, useId, useRef, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import {
  PLACE_NAME_LIMIT,
  type PhotoCrop,
  type PlaceSource,
  type UploadedPhoto,
} from '../shared/persona-images';
import { integerCrop, moveCrop } from './crop-model';
import { ImageItemsForm, writingItems } from './ImageItemsForm';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { placeCrop, sameCrop } from './persona-image-model';
import {
  ImageChoice,
  ImageSkeleton,
  ImageStrip,
  ImageTabs,
  type ImageTab,
  PhotoBox,
  StudioPhoto,
} from './persona-image-parts';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';
import './persona-images.css';

const PHOTO_NOTE = '사람이 없는 배경 사진을 올리세요. 올린 사진을 그대로 장소로 씁니다.';

/** The 9:16 part of an uploaded photo, dragged or moved with the arrow keys. */
function CropBox({
  photo,
  crop,
  disabled,
  onChange,
}: {
  photo: UploadedPhoto;
  crop: PhotoCrop;
  disabled: boolean;
  onChange(crop: PhotoCrop): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; crop: PhotoCrop } | null>(null);
  const move = (from: PhotoCrop, dx: number, dy: number) => {
    const next = integerCrop(moveCrop(from, dx, dy, photo), photo);
    if (!disabled && !sameCrop(next, crop)) onChange(next);
  };
  const wide = crop.width < photo.width;
  return (
    <div
      ref={box}
      className="persona-image-crop"
      tabIndex={0}
      role="group"
      aria-label={`쓸 부분 맞추기, ${wide ? '왼쪽·오른쪽' : '위·아래'} 방향키`}
      style={{ aspectRatio: `${photo.width} / ${photo.height}` }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, crop };
      }}
      onPointerMove={(event) => {
        if (!drag.current || !box.current) return;
        const scale = photo.width / box.current.clientWidth;
        move(
          drag.current.crop,
          (event.clientX - drag.current.x) * scale,
          (event.clientY - drag.current.y) * scale,
        );
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        const step = {
          ArrowLeft: [-10, 0],
          ArrowRight: [10, 0],
          ArrowUp: [0, -10],
          ArrowDown: [0, 10],
        }[event.key];
        if (!step) return;
        event.preventDefault();
        move(crop, step[0]!, step[1]!);
      }}
    >
      <StudioPhoto url={photo.url} alt="올린 사진" />
      <div
        className="persona-image-frame"
        style={{
          left: `${(crop.x / photo.width) * 100}%`,
          top: `${(crop.y / photo.height) * 100}%`,
          width: `${(crop.width / photo.width) * 100}%`,
          height: `${(crop.height / photo.height) * 100}%`,
        }}
      />
    </div>
  );
}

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
  const id = useId();
  const personaId = persona.id;
  const { open, run } = images;
  const [tab, setTab] = useState<ImageTab>('ai');
  const [asked, setAsked] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  /** [인물 포함] of the candidates, and of the uploaded photo. */
  const [withPerson, setWithPerson] = useState({ ai: false, photo: false });
  const [moved, setMoved] = useState<{ photoId: string; crop: PhotoCrop } | null>(null);
  useEffect(() => {
    void open(personaId);
  }, [open, personaId]);
  const { places, placePhoto, jobs } = images.studio(personaId);
  const { placeId, placeName, photoName, items } = images.draft(personaId);
  const placeJobs = jobs.filter((job) => job.kind === 'place');
  const making = asked || placeJobs.length > 0;
  const chosen = places.find((place) => place.id === placeId);
  const total = places.length + placeJobs.length;
  const crop =
    placePhoto &&
    (moved?.photoId === placePhoto.id
      ? moved.crop
      : (placePhoto.preview?.crop ?? placeCrop(placePhoto)));
  const whole = placePhoto && crop?.width === placePhoto.width && crop.height === placePhoto.height;
  const photoPreview =
    placePhoto?.preview && crop && sameCrop(placePhoto.preview.crop, crop)
      ? placePhoto.preview.url
      : null;
  const name = tab === 'ai' ? placeName : photoName;
  const source: PlaceSource | null =
    tab === 'ai' ? (chosen ? { candidateId: chosen.id } : null) : crop ? { crop } : null;

  /** The place asked for last; only its failure takes the box off again. */
  const lastPreview = useRef<Partial<Record<'ai' | 'photo', PlaceSource>>>({});
  /** Puts the person into a place; the box goes off again when that does not work. */
  async function preview(of: 'ai' | 'photo', place: PlaceSource) {
    lastPreview.current[of] = place;
    setWithPerson((now) => ({ ...now, [of]: true }));
    const made = await run(window.threadsMedia.previewPlace({ personaId, source: place }));
    if (!made && lastPreview.current[of] === place)
      setWithPerson((now) => ({ ...now, [of]: false }));
  }
  const include = (of: 'ai' | 'photo') => (
    <label className="persona-image-check">
      <input
        type="checkbox"
        checked={withPerson[of]}
        disabled={saving}
        onChange={(event) => {
          if (event.target.checked && source) void preview(of, source);
          else setWithPerson((now) => ({ ...now, [of]: false }));
        }}
      />
      인물 포함
    </label>
  );
  async function photo(action: Parameters<typeof run>[0]) {
    setImporting(true);
    if (await run(action)) setWithPerson((now) => ({ ...now, photo: false }));
    setImporting(false);
  }
  const pick = () => void photo(window.threadsMedia.pickImagePhoto({ personaId, use: 'place' }));
  async function save() {
    if (!source) return;
    setSaving(true);
    const saved = await run(
      window.threadsMedia.savePlace({ personaId, name: name.trim(), source }),
      '장소를 저장했습니다.',
    );
    if (!saved) {
      setSaving(false);
      return;
    }
    images.edit(personaId, (draft) => ({
      placeId: null,
      placeName: '',
      photoName: '',
      items: { ...draft.items, place: {} },
    }));
    await images.refresh();
    onSaved();
  }
  const nameField = (
    <div>
      <label className="persona-image-label" htmlFor={id}>
        장소 이름
      </label>
      <input
        id={id}
        className="persona-image-text"
        value={name}
        maxLength={PLACE_NAME_LIMIT}
        autoComplete="off"
        placeholder="예: 안방 문 앞"
        disabled={saving}
        onChange={(event) => {
          const { value } = event.target;
          images.edit(personaId, () =>
            tab === 'ai' ? { placeName: value } : { photoName: value },
          );
        }}
      />
    </div>
  );
  return (
    <ManagedThreadsActionDialog
      title={`${persona.name} · 장소 추가`}
      subtitle="늘 같은 자리에서 찍은 것처럼 보이게 할 배경"
      className="persona-image-dialog"
      busy={saving}
      focusInput={false}
      onClose={onClose}
      footer={
        <div className="persona-image-footer">
          <button type="button" disabled={saving} onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={saving || making || !source || !name.trim() || (tab === 'photo' && importing)}
            title={making ? '장소 후보를 만드는 중입니다. 끝나면 저장할 수 있습니다.' : undefined}
            onClick={() => void save()}
          >
            {saving ? '저장 중…' : '저장'}
          </button>
        </div>
      }
    >
      <div className="persona-image-body">
        <ImageTabs photoLabel="이미지 올리기" tab={tab} onChange={setTab} />
        {tab === 'ai' ? (
          <>
            <ImageItemsForm
              kind="place"
              label="장소 설명"
              persona={persona}
              daily={daily}
              images={images}
            />
            <div>
              <button
                type="button"
                className="primary"
                disabled={making || saving || writingItems(daily, persona, 'place')}
                onClick={() => {
                  setAsked(true);
                  void run(
                    window.threadsMedia.makePlaceCandidate({ personaId, items: items.place }),
                  ).then(() => setAsked(false));
                }}
              >
                {making ? '만드는 중…' : '후보 만들기'}
              </button>
            </div>
            {total > 0 && (
              <section>
                <div className="persona-image-heading">
                  <h4>장소 후보</h4>
                  <span>
                    {total}곳{chosen ? '' : ' · 마음에 드는 장소를 누르세요'}
                  </span>
                  {chosen && include('ai')}
                </div>
                <ImageStrip
                  label="후보"
                  columns={5}
                  first={placeId}
                  slides={[
                    ...places.map((place, index) => {
                      const on = place === chosen;
                      const shown = on && withPerson.ai;
                      return {
                        key: place.id,
                        content: (
                          <ImageChoice
                            tall
                            url={(shown && place.preview) || place.url}
                            name={`후보 ${index + 1}`}
                            note={shown && !place.preview ? '인물 합성 중…' : undefined}
                            chosen={on}
                            disabled={saving}
                            onChoose={() => {
                              images.edit(personaId, (draft) => ({
                                placeId: place.id,
                                placeName:
                                  draft.placeName ||
                                  [...place.place].slice(0, PLACE_NAME_LIMIT).join(''),
                              }));
                              if (withPerson.ai && !on)
                                void preview('ai', { candidateId: place.id });
                            }}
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
              </section>
            )}
            {chosen && nameField}
          </>
        ) : placePhoto && crop ? (
          <>
            <div className="persona-image-cropping">
              <section>
                <div className="persona-image-heading">
                  <h4>올린 사진</h4>
                  {!whole && (
                    <span>9:16이 아니라서 잘라 씁니다. 네모를 끌어 쓸 부분을 맞추세요.</span>
                  )}
                </div>
                {whole ? (
                  <div className="persona-image-whole">
                    <StudioPhoto url={placePhoto.url} alt="올린 사진" />
                  </div>
                ) : (
                  <CropBox
                    photo={placePhoto}
                    crop={crop}
                    disabled={saving}
                    onChange={(next) => {
                      setMoved({ photoId: placePhoto.id, crop: next });
                      setWithPerson((now) => ({ ...now, photo: false }));
                    }}
                  />
                )}
                <div>
                  <button type="button" disabled={importing || saving} onClick={pick}>
                    {importing ? '가져오는 중…' : '사진 바꾸기'}
                  </button>
                </div>
              </section>
              <section>
                <div className="persona-image-heading">
                  <h4>장소</h4>
                  {include('photo')}
                </div>
                <div className="persona-image-shot is-tall">
                  {withPerson.photo && photoPreview ? (
                    <StudioPhoto url={photoPreview} alt="인물을 넣은 장소" />
                  ) : (
                    <div
                      className="persona-image-cut"
                      style={{
                        width: `${(placePhoto.width / crop.width) * 100}%`,
                        height: `${(placePhoto.height / crop.height) * 100}%`,
                        left: `${(-crop.x / crop.width) * 100}%`,
                        top: `${(-crop.y / crop.height) * 100}%`,
                      }}
                    >
                      <StudioPhoto url={placePhoto.url} alt="장소" />
                    </div>
                  )}
                  {withPerson.photo && !photoPreview && (
                    <span className="persona-image-tag">인물 합성 중…</span>
                  )}
                </div>
              </section>
            </div>
            {nameField}
          </>
        ) : (
          <PhotoBox
            title="＋ 사진 1장 올리기"
            busy={importing}
            onPick={pick}
            onDrop={([file]) =>
              void photo(
                window.threadsMedia.addImagePhoto({ personaId, use: 'place', file: file! }),
              )
            }
          >
            사진을 여기에 끌어다 놓거나 눌러서 고르세요.
            <br />
            {PHOTO_NOTE}
          </PhotoBox>
        )}
      </div>
    </ManagedThreadsActionDialog>
  );
}
