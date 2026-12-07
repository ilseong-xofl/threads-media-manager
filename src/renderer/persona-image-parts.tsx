import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { describedItems, IMAGE_FIELDS, type ImageVia } from '../shared/persona-images';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { limitTime } from './persona-image-model';
import { useToast } from './toast';
import type { PersonaImagesState } from './use-persona-images';

export type ImageTab = 'ai' | 'photo';
/** The two ways of a window: made by AI, or from files. */
export function ImageTabs({
  photoLabel,
  tab,
  onChange,
}: {
  photoLabel: string;
  tab: ImageTab;
  onChange(tab: ImageTab): void;
}) {
  return (
    <div className="image-studio-tabs" role="tablist">
      {(['ai', 'photo'] as const).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => onChange(id)}
        >
          {id === 'ai' ? 'AI로 만들기' : photoLabel}
        </button>
      ))}
    </div>
  );
}

/** Says when the subscription works again, while it is used up. */
function LimitNote({ images: { ways, now } }: { images: PersonaImagesState }) {
  return (
    ways.until !== null && (
      <p className="persona-image-limit" role="status">
        내 구독으로 만들 수 있는 만큼 다 만들었습니다. {limitTime(ways.until, now)}부터 다시 만들 수
        있습니다.
      </p>
    )
  );
}
/**
 * The two ways to make an image (2026-12-07): with the employee's ChatGPT, or with the API, which
 * can be pressed only after the first did not work.
 */
export function MakeButtons({
  images,
  label,
  disabled,
  title,
  narrow = false,
  onMake,
}: {
  images: PersonaImagesState;
  label: string;
  disabled: boolean;
  title?: string;
  /** One below the other, without the note the window already has; the API only while it is on. */
  narrow?: boolean;
  onMake(via: ImageVia): void;
}) {
  const { until, api } = images.ways;
  return (
    <div className={`image-studio-ways${narrow ? ' is-narrow' : ''}`}>
      {!narrow && <LimitNote images={images} />}
      <button
        type="button"
        className="image-studio-green"
        disabled={disabled || until !== null}
        title={title}
        onClick={() => onMake('subscription')}
      >
        {label}
      </button>
      {(api || !narrow) && (
        <button
          type="button"
          className={api ? 'image-studio-green' : undefined}
          disabled={disabled || !api}
          title={title}
          onClick={() => onMake('api')}
        >
          API 생성
        </button>
      )}
    </div>
  );
}

/**
 * A photo of this feature, read once it comes into view; one that cannot be read says so instead
 * of staying blank.
 */
export function StudioPhoto({ url, alt = '' }: { url: string; alt?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return failed === url ? (
    <span className="persona-image-missing">사진을 불러오지 못했습니다.</span>
  ) : (
    <img loading="lazy" src={url} alt={alt} draggable={false} onError={() => setFailed(url)} />
  );
}

/** The dashed box a photo is dropped on, or chosen with a press. */
export function PhotoBox({
  title,
  children,
  busy,
  multiple = false,
  onPick,
  onDrop,
}: {
  title: string;
  children: ReactNode;
  busy: boolean;
  multiple?: boolean;
  onPick(): void;
  onDrop(files: File[]): void;
}) {
  const notify = useToast();
  const [over, setOver] = useState(false);
  useEffect(() => {
    // A file dropped beside the box must never navigate the app away.
    const stay = (event: globalThis.DragEvent) => event.preventDefault();
    window.addEventListener('dragover', stay);
    window.addEventListener('drop', stay);
    return () => {
      window.removeEventListener('dragover', stay);
      window.removeEventListener('drop', stay);
    };
  }, []);
  return (
    <button
      type="button"
      className={`persona-image-box${over ? ' is-over' : ''}`}
      disabled={busy}
      onClick={onPick}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const files = Array.from(event.dataTransfer.files);
        if (files.length === 0 || (!multiple && files.length > 1))
          notify({
            error: true,
            message: multiple
              ? '내 컴퓨터에 저장된 이미지를 끌어다 놓으세요.'
              : '내 컴퓨터에 저장된 사진 1장을 끌어다 놓으세요.',
          });
        else onDrop(files);
      }}
    >
      {busy ? '가져오는 중…' : title}
      <span>{children}</span>
    </button>
  );
}

export interface ImageSlide {
  key: string;
  /** Brought into view as it appears: one just asked for or loaded. */
  reveal?: boolean;
  content: ReactNode;
}
/** What was made, in rows that scroll; what is chosen changes only when staff press one. */
export function ImageGrid({
  label,
  columns = 3,
  slides,
  first,
  multiple = false,
}: {
  label: string;
  columns?: 2 | 3;
  slides: ImageSlide[];
  /** The one in view as the grid appears. */
  first: string | null;
  multiple?: boolean;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = known.current;
    known.current = new Set(slides.map((slide) => slide.key));
    const index = slides.findIndex((slide) =>
      before ? slide.reveal && !before.has(slide.key) : slide.key === first,
    );
    if (index < 0) return;
    const show = (behavior: ScrollBehavior) =>
      grid.current?.children[index]?.scrollIntoView({ block: 'nearest', behavior });
    if (before) show('smooth');
    // A window has no layout before it opens, which is right after this.
    else requestAnimationFrame(() => show('instant'));
  });
  return (
    <div
      ref={grid}
      className={`image-studio-grid is-${columns}`}
      role={multiple ? 'group' : 'radiogroup'}
      aria-label={label}
    >
      {slides.map((slide) => (
        <div key={slide.key}>{slide.content}</div>
      ))}
    </div>
  );
}
/** One candidate to press: its photo with its name, or with its number in the order. */
export function ImageChoice({
  url,
  name,
  note,
  chosen,
  order,
  tall = false,
  disabled = false,
  onChoose,
}: {
  url: string;
  /** 후보 n, also read aloud; only read aloud when several can be chosen. */
  name: string;
  /** Shown in place of the name, e.g. while the person is put in. */
  note?: string;
  chosen: boolean;
  /** The place in the order pressed, when several can be chosen. */
  order?: number;
  tall?: boolean;
  disabled?: boolean;
  onChoose(): void;
}) {
  return (
    <button
      type="button"
      role={order === undefined ? 'radio' : 'checkbox'}
      aria-checked={chosen}
      aria-label={name}
      className={`persona-image-slide${tall ? ' is-tall' : ''}${chosen ? ' is-chosen' : ''}`}
      disabled={disabled}
      onClick={onChoose}
    >
      <StudioPhoto url={url} />
      {order === undefined ? (
        <span className="persona-image-tag">{note ?? name}</span>
      ) : (
        <span className="persona-image-tick">{chosen ? order : ''}</span>
      )}
    </button>
  );
}
export const ImageSkeleton = ({ tall = false }: { tall?: boolean }) => (
  <div
    className={`persona-image-skeleton${tall ? ' is-tall' : ''}`}
    role="status"
    aria-label="만드는 중"
  />
);

/** What a person was made with: the saved one's and a candidate's. */
export function PersonDetailDialog({
  description,
  onClose,
}: {
  description: string;
  onClose(): void;
}) {
  const items = describedItems(description);
  return (
    <ManagedThreadsActionDialog title="인물 설명" busy={false} focusInput={false} onClose={onClose}>
      <div className="daily-fields persona-image-fields">
        {IMAGE_FIELDS.person.map(
          ({ key, label }) =>
            items[key] && (
              <div key={key} className="daily-field">
                <span className="daily-field-name">{label}:</span>
                <span>{items[key]}</span>
              </div>
            ),
        )}
      </div>
      <div className="threads-actions managed-threads-dialog-actions">
        <button type="button" onClick={onClose}>
          닫기
        </button>
      </div>
    </ManagedThreadsActionDialog>
  );
}

/** Asks for one line of text, beside the photo it is about. */
export function ImageTextDialog({
  title,
  label,
  placeholder,
  note,
  action,
  photo,
  initial = '',
  limit,
  required = false,
  busy = false,
  images,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  placeholder: string;
  note?: string;
  /** The name of the button that goes on. */
  action: string;
  photo?: ReactNode;
  initial?: string;
  limit: number;
  required?: boolean;
  busy?: boolean;
  /** Given when the text makes an image, which the API can do too while it is on. */
  images?: PersonaImagesState;
  onSubmit(text: string, via: ImageVia): void;
  onClose(): void;
}) {
  const id = useId();
  const [text, setText] = useState(initial);
  const usedUp = !!images && images.ways.until !== null;
  return (
    <ManagedThreadsActionDialog title={title} busy={busy} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !usedUp && (!required || text.trim())) onSubmit(text.trim(), 'subscription');
        }}
      >
        <div className="persona-image-ask">
          {photo}
          <div>
            <label htmlFor={id}>{label}</label>
            <input
              id={id}
              className="persona-image-text"
              value={text}
              maxLength={limit}
              autoComplete="off"
              placeholder={placeholder}
              disabled={busy}
              onChange={(event) => setText(event.target.value)}
            />
            {note && <p className="persona-image-note">{note}</p>}
            {images && <LimitNote images={images} />}
          </div>
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            취소
          </button>
          {images?.ways.api && (
            <button type="button" className="primary" onClick={() => onSubmit(text.trim(), 'api')}>
              API 생성
            </button>
          )}
          <button
            type="submit"
            className="primary"
            disabled={busy || usedUp || (required && !text.trim())}
          >
            {busy ? '저장 중…' : action}
          </button>
        </div>
      </form>
    </ManagedThreadsActionDialog>
  );
}
