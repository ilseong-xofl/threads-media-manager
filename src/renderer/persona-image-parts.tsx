import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DESCRIBED_FIELDS, describedItems, type ImageFormKind } from '../shared/persona-images';
import { Icon } from './Icon';
import {
  cancelManagedThreadsDialog,
  ManagedThreadsActionDialog,
} from './ManagedThreadsActionDialog';

/** On a photo: makes it once more at once. */
export function RemakeButton({
  name,
  action,
  icon = false,
  disabled,
  onMake,
}: {
  /** The photo, read aloud with the action. */
  name: string;
  action: string;
  /** Shows the icon for drawing again in place of the action. */
  icon?: boolean;
  disabled: boolean;
  onMake(): void;
}) {
  return (
    <button
      type="button"
      className="persona-image-remake"
      aria-label={`${name} ${action}`}
      title={action}
      disabled={disabled}
      onClick={onMake}
    >
      {icon ? <Icon name="reset" /> : action}
    </button>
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

export interface ImageSlide {
  key: string;
  content: ReactNode;
}
/**
 * What was made, in rows that scroll; one just made comes into view. What is chosen changes only
 * when staff press one.
 */
export function ImageGrid({
  label,
  columns = 3,
  slides,
  first,
  top = 0,
  multiple = false,
}: {
  label: string;
  columns?: 2 | 3;
  slides: ImageSlide[];
  /** The one in view as the grid appears. */
  first: string | null;
  /** Goes back to the top each time this changes. */
  top?: number;
  multiple?: boolean;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = known.current;
    known.current = new Set(slides.map((slide) => slide.key));
    const index = slides.findIndex((slide) =>
      before ? !before.has(slide.key) : slide.key === first,
    );
    if (index < 0) return;
    const show = (behavior: ScrollBehavior) =>
      grid.current?.children[index]?.scrollIntoView({ block: 'nearest', behavior });
    if (before) show('smooth');
    // A window has no layout before it opens, which is right after this.
    else requestAnimationFrame(() => show('instant'));
  });
  useEffect(() => {
    grid.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [top]);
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
  chosen,
  order,
  used = false,
  tall = false,
  disabled = false,
  onChoose,
}: {
  url: string;
  /** 후보 n, also read aloud; only read aloud when several can be chosen. */
  name: string;
  chosen: boolean;
  /** The place in the order pressed, when several can be chosen. */
  order?: number;
  /** A post has it, so it cannot be chosen. */
  used?: boolean;
  tall?: boolean;
  disabled?: boolean;
  onChoose(): void;
}) {
  return (
    <button
      type="button"
      role={order === undefined ? 'radio' : 'checkbox'}
      aria-checked={chosen}
      aria-label={used ? `${name} 사용 중` : name}
      className={`persona-image-slide${tall ? ' is-tall' : ''}${chosen ? ' is-chosen' : ''}${used ? ' is-used' : ''}`}
      disabled={disabled || used}
      onClick={onChoose}
    >
      <StudioPhoto url={url} />
      {used || order === undefined ? (
        <span className="persona-image-tag">{used ? '사용 중' : name}</span>
      ) : (
        chosen && <span className="persona-image-tick">{order}</span>
      )}
    </button>
  );
}
/**
 * A photo to choose, with what it was made with, a larger view and a way to delete it unless it is
 * in use (2026-12-08).
 */
export function CandidateCard({
  fixed,
  onInfo,
  onDownload,
  onDelete,
  children,
  ...choice
}: Parameters<typeof ImageChoice>[0] & {
  /** It cannot be downloaded or deleted now. */
  fixed: boolean;
  onInfo(): void;
  /** Saves a copy; only the images for posts have it. */
  onDownload?(): void;
  onDelete(): void;
  /** More to press on the photo. */
  children?: ReactNode;
}) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <div className="persona-image-candidate">
      <ImageChoice {...choice} />
      <button
        type="button"
        className="daily-icon-button is-info"
        aria-label={`${choice.name} 정보`}
        title="정보"
        onClick={onInfo}
      >
        <Icon name="notice" />
      </button>
      <button
        type="button"
        className="daily-icon-button is-info is-zoom"
        aria-label={`${choice.name} 확대`}
        title="확대"
        onClick={() => setZoomed(true)}
      >
        <Icon name="zoom" />
      </button>
      {children}
      {onDownload && (
        <button
          type="button"
          className="daily-icon-button is-download"
          aria-label={`${choice.name} 다운로드`}
          title="다운로드"
          disabled={fixed}
          onClick={onDownload}
        >
          <Icon name="download" />
        </button>
      )}
      {!choice.used && (
        <button
          type="button"
          className="daily-icon-button"
          aria-label={`${choice.name} 삭제`}
          title="삭제"
          disabled={fixed}
          onClick={onDelete}
        >
          <Icon name="trash" />
        </button>
      )}
      {zoomed && (
        <ImageZoomDialog url={choice.url} name={choice.name} onClose={() => setZoomed(false)} />
      )}
    </div>
  );
}
/** A photo as large as the window allows; a press anywhere or Esc closes it. */
function ImageZoomDialog({ url, name, onClose }: { url: string; name: string; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Closed while still in the page, so that the focus goes back to the button pressed.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="persona-image-zoom"
      aria-label={`${name} 확대`}
      onCancel={(event) => cancelManagedThreadsDialog(event, false, onClose)}
      onClick={onClose}
    >
      <StudioPhoto url={url} alt={name} />
      <button type="button" className="icon-button" aria-label="닫기" title="닫기">
        <Icon name="close" />
      </button>
    </dialog>
  );
}
/** Asks before a candidate or an image is deleted. */
export function CandidateDeleteDialog({
  title = '후보 삭제',
  name,
  trash = false,
  onDelete,
  onClose,
}: {
  title?: string;
  name: string;
  /** It goes to the computer's trash. */
  trash?: boolean;
  /** Deletes it; the window closes after, whether that worked or not. */
  onDelete(): Promise<unknown>;
  onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <ManagedThreadsActionDialog title={title} busy={busy} confirmation onClose={onClose}>
      <div className="managed-threads-confirm-copy">
        <p>
          <strong>{name}</strong> 사진을 {trash ? '휴지통으로 옮깁니다.' : '삭제합니다.'}
        </p>
      </div>
      <div className="threads-actions managed-threads-dialog-actions">
        <button type="button" disabled={busy} onClick={onClose}>
          취소
        </button>
        <button
          type="button"
          className="managed-threads-danger-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onDelete().then(onClose);
          }}
        >
          {busy ? '삭제하는 중…' : '삭제'}
        </button>
      </div>
    </ManagedThreadsActionDialog>
  );
}
const DETAIL_TITLES: Record<ImageFormKind, string> = {
  person: '인물 설명',
  place: '장소 설명',
  image: '이미지 설명',
};
/** What a person, a place or a post's image was made with, and the saved person's. */
export function ImageDetailDialog({
  kind,
  description,
  onClose,
}: {
  kind: ImageFormKind;
  description: string;
  onClose(): void;
}) {
  const items = describedItems(kind, description);
  return (
    <ManagedThreadsActionDialog
      title={DETAIL_TITLES[kind]}
      busy={false}
      focusInput={false}
      onClose={onClose}
    >
      {description ? (
        <div className={`daily-fields persona-image-fields is-${kind}`}>
          {DESCRIBED_FIELDS[kind].map(
            ({ key, label }) =>
              items[key] && (
                <div key={key} className="daily-field">
                  <span className="daily-field-name">{label}:</span>
                  <span>{items[key]}</span>
                </div>
              ),
          )}
        </div>
      ) : (
        <p>설명을 비워 두고 만든 후보입니다.</p>
      )}
      <div className="threads-actions managed-threads-dialog-actions">
        <button type="button" onClick={onClose}>
          닫기
        </button>
      </div>
    </ManagedThreadsActionDialog>
  );
}

/** Asks for one line of text. */
export function ImageTextDialog({
  title,
  label,
  placeholder,
  action,
  initial = '',
  limit,
  busy = false,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  placeholder: string;
  /** The name of the button that goes on. */
  action: string;
  initial?: string;
  limit: number;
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
          if (!busy && text.trim()) onSubmit(text.trim());
        }}
      >
        <div className="persona-image-ask">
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
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            취소
          </button>
          <button type="submit" className="primary" disabled={busy || !text.trim()}>
            {busy ? '저장 중…' : action}
          </button>
        </div>
      </form>
    </ManagedThreadsActionDialog>
  );
}
