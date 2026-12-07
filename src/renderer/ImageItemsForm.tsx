import { useId, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import {
  IMAGE_FIELDS,
  IMAGE_TEXT_LIMIT,
  PERSON_GENDER,
  type ImageFormKind,
  type ImageItems,
  type ImageShot,
  type WrittenFormKind,
} from '../shared/persona-images';
import { acceptsExample, DailyHint, useExample } from './daily-hint';
import { Icon } from './Icon';
import { ManagedThreadsActionDialog } from './ManagedThreadsActionDialog';
import { AIR_EXAMPLES, IMAGE_EXAMPLES } from './persona-image-model';
import { dailyItemsKey, type DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';

/** This form's items are being written by ChatGPT. */
export const writingItems = (daily: DailyState, persona: DailyPersona, kind: WrittenFormKind) =>
  daily.describing === dailyItemsKey(persona.id, kind);

/**
 * The described items of a person, a place or an image (2026-12-07), filled in like a new
 * persona's description. [AI 생성] has ChatGPT write them all, after asking when any is filled; the
 * person's are left to staff, and [초기화] empties them.
 */
export function ImageItemsForm({
  kind,
  label,
  shot,
  persona,
  daily,
  images,
}: {
  kind: ImageFormKind;
  /** How the image is taken, for `image` only. */
  shot?: ImageShot;
  /** The form's name, e.g. 인물 설명. */
  label: string;
  persona: DailyPersona;
  daily: DailyState;
  images: PersonaImagesState;
}) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const fields = IMAGE_FIELDS[kind];
  const typed = images.draft(persona.id).items[kind];
  const values: ImageItems = kind === 'person' ? { ...typed, gender: PERSON_GENDER } : typed;
  const change = (next: ImageItems) =>
    images.edit(persona.id, ({ items }) => ({ items: { ...items, [kind]: next } }));
  const writing = kind !== 'person' && writingItems(daily, persona, kind);
  const example = useExample(
    shot === 'air' ? AIR_EXAMPLES : IMAGE_EXAMPLES[kind],
    !writing && fields.some((field) => !values[field.key]),
  );
  // The example on screen as the form took focus.
  const [held, setHeld] = useState<string[] | null>(null);
  async function write(kind: WrittenFormKind) {
    setConfirming(false);
    change(Object.fromEntries(fields.map(({ key }) => [key, ''])));
    // Nothing written: what was there comes back.
    change((await daily.writeItems(persona.id, kind, shot)) ?? typed);
  }
  return (
    <section>
      <div className="persona-image-heading is-form">
        <label htmlFor={`${id}-${fields.findIndex((field) => field.key !== 'gender')}`}>
          {label}
        </label>
        {kind === 'person' ? (
          <button
            type="button"
            className="persona-image-reset"
            aria-label="초기화"
            title="초기화"
            onClick={() => change({})}
          >
            <Icon name="reset" />
          </button>
        ) : (
          <button
            type="button"
            disabled={daily.writing}
            title={daily.writing && !writing ? 'ChatGPT가 다른 글을 쓰고 있습니다.' : undefined}
            onClick={() => {
              if (fields.some(({ key }) => values[key]?.trim())) setConfirming(true);
              else void write(kind);
            }}
          >
            <Icon name="sparkles" />
            {writing ? '쓰는 중…' : 'AI 생성'}
          </button>
        )}
      </div>
      <div
        className="daily-fields persona-image-fields"
        onFocus={() => setHeld((now) => now ?? example)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setHeld(null);
        }}
      >
        {fields.map(({ key, label: name }, index) =>
          key === 'gender' ? (
            <div key={key} className="daily-field">
              <span className="daily-field-name">{name}:</span>
              <span>{values[key]}</span>
            </div>
          ) : (
            <label key={key} className="daily-field">
              <span className="daily-field-name">{name}:</span>
              <span className="daily-hint-field">
                <input
                  id={`${id}-${index}`}
                  value={values[key] ?? ''}
                  maxLength={IMAGE_TEXT_LIMIT}
                  autoComplete="off"
                  disabled={writing}
                  onChange={(event) => change({ ...typed, [key]: event.target.value })}
                  onKeyDown={(event) => {
                    if (values[key] || !acceptsExample(event)) return;
                    event.preventDefault();
                    change({ ...typed, [key]: (held ?? example)[index]! });
                  }}
                />
                {!values[key] && !writing && (
                  <DailyHint
                    moving={example[index]!}
                    held={(held ?? example)[index]!}
                    cycle={example.join()}
                  />
                )}
              </span>
            </label>
          ),
        )}
      </div>
      <p className="persona-image-note">
        비워 둔 항목은 AI가 알아서 정합니다. 회색 글씨는 예시이고 Tab을 누르면 그대로 들어갑니다.
      </p>
      {confirming && kind !== 'person' && (
        <ManagedThreadsActionDialog
          title={`${label} 초기화`}
          busy={false}
          confirmation
          onClose={() => setConfirming(false)}
        >
          <div className="managed-threads-confirm-copy">
            <p>지금 적힌 내용을 모두 지우고 AI가 새로 씁니다.</p>
          </div>
          <div className="threads-actions managed-threads-dialog-actions">
            <button type="button" onClick={() => setConfirming(false)}>
              취소
            </button>
            <button type="button" className="primary" onClick={() => void write(kind)}>
              확인
            </button>
          </div>
        </ManagedThreadsActionDialog>
      )}
    </section>
  );
}
