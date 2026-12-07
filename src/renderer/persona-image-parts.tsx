import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { useToast } from './toast';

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
    <div className="daily-post-tabs persona-image-tabs" role="tablist">
      {(['ai', 'photo'] as const).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          className={tab === id ? 'is-active' : ''}
          onClick={() => onChange(id)}
        >
          {id === 'ai' ? 'AI로 만들기' : photoLabel}
        </button>
      ))}
    </div>
  );
}

/** A photo of this feature; one that cannot be read says so instead of staying blank. */
export function StudioPhoto({ url, alt = '' }: { url: string; alt?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return failed === url ? (
    <span className="persona-image-missing">사진을 불러오지 못했습니다.</span>
  ) : (
    <img src={url} alt={alt} draggable={false} onError={() => setFailed(url)} />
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
      className={`persona-image-box is-wide${over ? ' is-over' : ''}`}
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
  /** Brought into view as it appears: a slide just asked for. */
  reveal?: boolean;
  content: ReactNode;
}
/**
 * Candidates side by side. The arrows only move the strip, each shown while there is more on its
 * side; what is chosen changes only when staff press a candidate.
 */
export function ImageStrip({
  label,
  columns,
  slides,
  first,
  multiple = false,
}: {
  label: string;
  columns: 4 | 5;
  slides: ImageSlide[];
  /** The slide in view as the window opens. */
  first: string | null;
  multiple?: boolean;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const measure = useCallback(() => {
    const element = strip.current;
    if (!element) return;
    const before = element.scrollLeft > 3;
    const after = element.scrollLeft < element.scrollWidth - element.clientWidth - 3;
    setMore((now) => (now.before === before && now.after === after ? now : { before, after }));
  }, []);
  const settle = () => {
    const element = strip.current;
    // A window has no layout before it opens; the observer below comes back once it has.
    if (!element?.clientWidth) return;
    const before = known.current;
    const index = before
      ? slides.findIndex((slide) => slide.reveal && !before.has(slide.key))
      : slides.findIndex((slide) => slide.key === first);
    known.current = new Set(slides.map((slide) => slide.key));
    const target = element.children[index] as HTMLElement | undefined;
    if (target)
      element.scrollTo({ left: target.offsetLeft, behavior: before ? 'smooth' : 'instant' });
    measure();
  };
  const settled = useRef(settle);
  useLayoutEffect(() => {
    settled.current = settle;
    settle();
  });
  useEffect(() => {
    const observer = new ResizeObserver(() => settled.current());
    observer.observe(strip.current!);
    return () => observer.disconnect();
  }, []);
  const move = (direction: 1 | -1) => {
    const element = strip.current;
    element?.scrollBy({ left: direction * (element.clientWidth + 12), behavior: 'smooth' });
  };
  return (
    <div className="persona-image-strip">
      <div
        ref={strip}
        className={`persona-image-carousel is-${columns}`}
        role={multiple ? 'group' : 'radiogroup'}
        aria-label={label}
        onScroll={measure}
      >
        {slides.map((slide) => (
          <div key={slide.key} className="persona-image-cell">
            {slide.content}
          </div>
        ))}
      </div>
      {more.before && (
        <button
          type="button"
          className="persona-image-arrow is-before"
          aria-label={`이전 ${label} 보기`}
          onClick={() => move(-1)}
        >
          ‹
        </button>
      )}
      {more.after && (
        <button
          type="button"
          className="persona-image-arrow is-after"
          aria-label={`다음 ${label} 보기`}
          onClick={() => move(1)}
        >
          ›
        </button>
      )}
    </div>
  );
}
/** One candidate to press: its photo, a tick (or its number in the order) and a name. */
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
      <span className="persona-image-tick">{chosen ? order || '✓' : ''}</span>
      {order === undefined && <span className="persona-image-tag">{note ?? name}</span>}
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
  onSubmit(text: string): void;
  onClose(): void;
}) {
  const id = useId();
  const [text, setText] = useState(initial);
  return (
    <ManagedThreadsActionDialog title={title} busy={busy} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && (!required || text.trim())) onSubmit(text.trim());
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
          </div>
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            취소
          </button>
          <button type="submit" className="primary" disabled={busy || (required && !text.trim())}>
            {busy ? '저장 중…' : action}
          </button>
        </div>
      </form>
    </ManagedThreadsActionDialog>
  );
}
