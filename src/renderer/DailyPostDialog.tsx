import { useEffect, useId, useRef, useState } from 'react';
import type { CaptionLanguage } from '../shared/contracts';
import {
  DAILY_CAPTION_IMAGES,
  DAILY_KOREAN_DRAFT_LIMIT,
  DAILY_MEDIA_LIMIT,
  DAILY_TEXT_LIMIT,
  dailyTextLength,
  type DailyDraft,
  type DailyMedia,
  type DailyPersona,
  type DailyPost,
  type DailyPostKind,
  type DailyReply,
} from '../shared/daily';
import { MENT_BODY_LIMIT, mentLength, type Ment } from '../shared/ments';
import { DailyMediaField } from './DailyMediaField';
import { Icon } from './Icon';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { MentPicker, type MentPlace } from './MentPicker';
import { MentRegisterDialog } from './MentRegisterDialog';
import { useMentCatalog } from './use-ments';
import './managed-threads.css';

const languageNames: Record<CaptionLanguage, string> = {
  ko: '한국어',
  ja: '일본어',
  en: '영어',
};
/** The 글 종류 tabs at the top of a post's window (2026-11-30), with the line under them. */
const postKinds: { value: 'daily' | 'ad'; label: string; note: string }[] = [
  { value: 'daily', label: '일상', note: '일상 글은 댓글에 AI 답글이 자동으로 달립니다.' },
  {
    value: 'ad',
    label: '광고',
    note: '광고 글은 AI 답글을 작성하지 않습니다.',
  },
];

/**
 * Edits a draft, or with no `post` writes a new one for the persona by hand. With `replyTo` it
 * does the same for the persona's answer to that reply (2026-11-21).
 */
export function DailyPostDialog({
  post,
  persona,
  busy,
  composing = false,
  replyTo,
  mediaReady = false,
  onCaption,
  onSave,
  onClose,
}: {
  post:
    | (Pick<DailyPost, 'text' | 'translation'> &
        Partial<Pick<DailyPost, 'topic' | 'media' | 'postKind'>>)
    | null;
  persona: DailyPersona;
  replyTo?: DailyReply;
  /** A work folder is set, so a post can take images and videos (2026-11-24). */
  mediaReady?: boolean;
  busy: boolean;
  /** The Korean draft is being written in the persona's language. */
  composing?: boolean;
  /** Writes a caption from these images of the window (2026-12-07); null when it could not. */
  onCaption?(media: string[], selectionId: string | null): Promise<DailyDraft | null>;
  /**
   * `fromKorean`: the text is Korean and the persona posts in another language. `topic` is the
   * topic field as typed (a post only). `media` are the attachment ids in posting order, the
   * ones added coming from `selectionId` (a post only). `postKind` is the 글 종류 tab (a post only).
   */
  onSave(
    text: string,
    fromKorean: boolean,
    topic: string,
    media: string[],
    selectionId: string | null,
    postKind: DailyPostKind,
    translation: string | null,
  ): Promise<boolean>;
  onClose(): void;
}) {
  const id = useId();
  const [text, setText] = useState(post?.text ?? '');
  const [topic, setTopic] = useState(post?.topic ?? '');
  const [postKind, setPostKind] = useState<DailyPostKind>(post?.postKind ?? 'daily');
  const [language, setLanguage] = useState<CaptionLanguage>(persona.language);
  const [media, setMedia] = useState<DailyMedia[]>(post?.media ?? []);
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  /** Ids copied into the selection in this dialog, as opposed to those the draft had. */
  const added = useRef(new Set<string>());
  const selection = useRef<string | null>(null);
  const kept = useRef(false);
  // Closing without saving (취소, X, Esc) drops what this dialog added; a saved post keeps it.
  useEffect(
    () => () => {
      if (selection.current && !kept.current)
        void window.threadsMedia
          .discardDailyMedia({ selectionId: selection.current })
          .catch(() => undefined);
    },
    [],
  );
  const fromKorean = !post && persona.language !== 'ko' && language === 'ko';
  // A Korean draft grows when it is written in some languages, so it gets a shorter limit.
  const limit = fromKorean ? DAILY_KOREAN_DRAFT_LIMIT[persona.language] : DAILY_TEXT_LIMIT;
  const length = dailyTextLength(text);
  // With an attachment the text may be empty (2026-11-24).
  const valid =
    (media.length > 0 || dailyTextLength(text.trim()) >= 1) &&
    length <= limit &&
    media.length <= DAILY_MEDIA_LIMIT;
  const personaLanguage = languageNames[persona.language];
  const [captioning, setCaptioning] = useState(false);
  const [confirmingCaption, setConfirmingCaption] = useState(false);
  /** The caption written last; its Korean goes with the text as long as the text is the same. */
  const [caption, setCaption] = useState<DailyDraft | null>(null);
  const captionImages = media
    .filter((file) => file.kind === 'image' && file.url)
    .slice(0, DAILY_CAPTION_IMAGES)
    .map((file) => file.id);
  const translation = caption?.text === text.trim() ? caption.translation : null;
  const meaning = caption ? translation : post?.translation;
  async function writeCaption() {
    setConfirmingCaption(false);
    setCaptioning(true);
    const written = await onCaption!(
      captionImages,
      captionImages.some((mediaId) => added.current.has(mediaId)) ? selectionId : null,
    );
    if (written) {
      setCaption(written);
      setText(written.text);
      setPickedId(null);
    }
    setCaptioning(false);
  }
  const working = busy || composing || importing || captioning;
  const kind = replyTo ? '답글' : '글';
  // A post (not an answer) can take a saved ment as its body (2026-11-24).
  const [catalog, setCatalog] = useMentCatalog(!replyTo);
  const [place, setPlace] = useState<MentPlace>({ brandId: null, productId: null });
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<Ment | null>(null);
  // ...and its text can be kept as a new ment under a product that exists (2026-11-25).
  const [registering, setRegistering] = useState(false);
  const canRegister = !!catalog && catalog.brands.some((brand) => brand.products.length > 0);
  const registrable = text.trim() !== '' && mentLength(text) <= MENT_BODY_LIMIT;
  function fill(ment: Ment) {
    setText(ment.body);
    setPickedId(ment.id);
  }
  /** Fills the body with the ment, asking first when it would replace other text. */
  function pick(ment: Ment) {
    if (text.trim() && text.trim() !== ment.body.trim()) setReplacing(ment);
    else fill(ment);
  }
  return (
    <ManagedThreadsActionDialog
      title={replyTo ? (post ? '답글 수정' : '답글 쓰기') : post ? '초안 수정' : '수동 작성'}
      // Files being copied do not hold the dialog: closing it stops and drops them.
      busy={busy || composing || captioning}
      onClose={onClose}
      className={replyTo ? undefined : 'daily-post-dialog'}
    >
      <form
        className="daily-post-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (working || !valid) return;
          const ids = media.map((file) => file.id);
          // A selection whose files were all left out is dropped on close, not sent.
          const used = ids.some((mediaId) => added.current.has(mediaId)) ? selectionId : null;
          void onSave(text, fromKorean, topic, ids, used, postKind, translation).then((saved) => {
            if (!saved) return;
            kept.current = used !== null;
            onClose();
          });
        }}
      >
        {/* The fields; in 수동 작성·초안 수정 only they scroll, above the fixed actions. */}
        <div className="daily-form">
          {/* A post's kind and topic share the top row (2026-12-01); an answer has neither. */}
          {!replyTo && (
            <div className="daily-post-head">
              {/* An image post stays one (2026-12-07). */}
              {postKind !== 'image' && (
                <div className="daily-post-kind">
                  <span className="daily-post-kind-label" aria-hidden="true">
                    글 종류
                  </span>
                  {/* One of two values, so pressed buttons rather than tabs (2026-11-30). */}
                  <div
                    className="daily-post-tabs daily-post-kind-tabs"
                    role="group"
                    aria-label="글 종류"
                  >
                    {postKinds.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={postKind === option.value}
                        className={postKind === option.value ? 'is-active' : ''}
                        disabled={working}
                        onClick={() => setPostKind(option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <p className="daily-form-note">
                    {postKinds.find((option) => option.value === postKind)!.note}
                  </p>
                </div>
              )}
              <div className="daily-post-topic">
                <label htmlFor={`${id}-topic`}>토픽</label>
                <input
                  id={`${id}-topic`}
                  type="text"
                  value={topic}
                  disabled={working}
                  placeholder="선택 · 예: Mom Threads"
                  onChange={(event) => setTopic(event.target.value)}
                />
                {postKind !== 'image' && (
                  <p className="daily-form-note">글에 붙일 Threads 토픽입니다.</p>
                )}
              </div>
            </div>
          )}
          {!replyTo && (
            <DailyMediaField
              media={media}
              selectionId={selectionId}
              ready={mediaReady}
              disabled={busy || composing || captioning}
              onChange={setMedia}
              onAdd={(id, files) => {
                selection.current = id;
                setSelectionId(id);
                files.forEach((file) => added.current.add(file.id));
                setMedia((shown) => [...shown, ...files]);
              }}
              onImporting={setImporting}
            />
          )}
          {replyTo && (
            <div className="daily-answer-to">
              <strong>@{replyTo.username}</strong>
              {replyTo.text && <p className="daily-card-body">{replyTo.text}</p>}
              {replyTo.translation && (
                <p className="daily-card-translation">{replyTo.translation}</p>
              )}
            </div>
          )}
          {!post && persona.language !== 'ko' && (
            <>
              <label htmlFor={`${id}-language`}>작성 언어</label>
              <select
                id={`${id}-language`}
                value={language}
                disabled={working}
                onChange={(event) => setLanguage(event.target.value as CaptionLanguage)}
              >
                <option value={persona.language}>{personaLanguage}</option>
                <option value="ko">한국어</option>
              </select>
              <p className="daily-form-note">
                {fromKorean
                  ? `한국어로 쓰면 ${personaLanguage} ${kind}로 바꿔 초안에 넣습니다. 쓴 내용은 한국어 뜻으로 함께 보입니다.${
                      replyTo ? ' 바꿀 때 댓글 내용은 ChatGPT에 보내지 않습니다.' : ''
                    }${
                      limit < DAILY_TEXT_LIMIT
                        ? ` ${personaLanguage}로 바꾸면 길이가 두 배쯤 늘어 ${limit}자까지 쓸 수 있습니다.`
                        : ''
                    }`
                  : `쓴 그대로 초안에 넣${replyTo ? '습니다' : '고 한국어 뜻을 만듭니다'}. ${personaLanguage} 작문이 어렵다면 한국어를 고르세요.`}
              </p>
            </>
          )}
          {!replyTo && catalog && catalog.brands.length > 0 && (
            <MentPicker
              catalog={catalog}
              place={place}
              mentId={pickedId}
              disabled={working}
              onSelect={setPlace}
              onPick={pick}
            />
          )}
          <div className="daily-post-text">
            <label htmlFor={`${id}-text`}>본문</label>
            {onCaption && captionImages.length > 0 && (
              <button
                type="button"
                className="daily-generate"
                disabled={working}
                onClick={() => {
                  if (text.trim()) setConfirmingCaption(true);
                  else void writeCaption();
                }}
              >
                <Icon name="sparkles" />
                {captioning ? '쓰는 중…' : '캡션 만들기'}
              </button>
            )}
          </div>
          <textarea
            id={`${id}-text`}
            value={text}
            rows={8}
            disabled={working}
            aria-describedby={`${id}-count`}
            onChange={(event) => setText(event.target.value)}
          />
          <p id={`${id}-count`} className={`daily-form-count ${length > limit ? 'is-over' : ''}`}>
            {length} / {limit}
          </p>
          {meaning && (
            <>
              <p className="daily-card-translation">{meaning}</p>
              <p className="daily-form-note">
                {replyTo
                  ? '본문을 고쳐 저장하면 한국어 뜻은 지워집니다.'
                  : '본문을 고쳐 저장하면 한국어 뜻을 다시 만듭니다.'}
              </p>
            </>
          )}
        </div>
        <div className="threads-actions managed-threads-dialog-actions">
          {canRegister && (
            <button
              type="button"
              className="daily-ment-register"
              disabled={working || !registrable}
              onClick={() => setRegistering(true)}
            >
              멘트 등록
            </button>
          )}
          <button type="button" disabled={busy || composing || captioning} onClick={onClose}>
            취소
          </button>
          <button type="submit" className="primary" disabled={working || !valid}>
            {composing ? `${personaLanguage}로 바꾸는 중…` : busy ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
      {confirmingCaption && (
        <ManagedThreadsActionDialog
          title="본문 바꾸기"
          busy={false}
          confirmation
          onClose={() => setConfirmingCaption(false)}
        >
          <div className="managed-threads-confirm-copy">
            <p>AI가 사진을 보고 쓴 캡션으로 본문을 바꿀까요? 지금 쓴 내용은 사라집니다.</p>
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            <button type="button" onClick={() => setConfirmingCaption(false)}>
              취소
            </button>
            <button type="button" className="primary" onClick={() => void writeCaption()}>
              확인
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
      {replacing && (
        <ManagedThreadsActionDialog
          title="본문 바꾸기"
          busy={false}
          confirmation
          onClose={() => setReplacing(null)}
        >
          <div className="managed-threads-confirm-copy">
            <p>본문을 &apos;{replacing.title}&apos; 멘트로 바꿀까요? 지금 쓴 내용은 사라집니다.</p>
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            {/* [취소] keeps the body and the ment it came from as they are. */}
            <button type="button" onClick={() => setReplacing(null)}>
              취소
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                fill(replacing);
                setReplacing(null);
              }}
            >
              확인
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
      {registering && catalog && (
        <MentRegisterDialog
          catalog={catalog}
          place={place}
          body={text}
          onCatalog={setCatalog}
          onSaved={(saved, at, mentId) => {
            // The boxes show the new ment, whose text the body already is.
            setCatalog(saved);
            setPlace(at);
            setPickedId(mentId);
            setRegistering(false);
          }}
          onClose={() => setRegistering(false)}
        />
      )}
    </ManagedThreadsActionDialog>
  );
}
