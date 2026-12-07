import { useId, useState } from 'react';
import type { DailyPersona } from '../shared/daily';
import {
  IMAGE_FIELDS,
  IMAGE_TEXT_LIMIT,
  PERSON_GENDER,
  type ImageFormKind,
  type ImageItems,
  type ImageShot,
} from '../shared/persona-images';
import { acceptsExample, DailyHint, useExample } from './daily-hint';
import { Icon } from './Icon';
import { AIR_EXAMPLES, IMAGE_EXAMPLES } from './persona-image-model';
import type { PersonaImagesState } from './use-persona-images';

/**
 * The described items of a person, a place or an image (2026-12-07), filled in like a new
 * persona's description. Staff fill them in, and [초기화] empties them all without asking.
 */
export function ImageItemsForm({
  kind,
  label,
  shot = 'full',
  persona,
  images,
}: {
  kind: ImageFormKind;
  /** How the image is taken, for `image` only. */
  shot?: ImageShot;
  /** The form's name, e.g. 인물 설명. */
  label: string;
  persona: DailyPersona;
  images: PersonaImagesState;
}) {
  const id = useId();
  const fields = IMAGE_FIELDS[kind];
  const typed = images.draft(persona.id).items[kind];
  const values: ImageItems = kind === 'person' ? { ...typed, gender: PERSON_GENDER } : typed;
  const change = (next: ImageItems) =>
    images.edit(persona.id, ({ items }) => ({ items: { ...items, [kind]: next } }));
  const example = useExample(
    shot === 'air' ? AIR_EXAMPLES : IMAGE_EXAMPLES[kind],
    fields.some((field) => !values[field.key]),
  );
  // The example on screen as the form took focus.
  const [held, setHeld] = useState<string[] | null>(null);
  return (
    <section>
      <div className="persona-image-heading is-form">
        <label htmlFor={`${id}-${fields.findIndex((field) => field.key !== 'gender')}`}>
          {label}
        </label>
        <button
          type="button"
          className="persona-image-reset"
          aria-label="초기화"
          title="초기화"
          onClick={() => change({})}
        >
          <Icon name="reset" />
        </button>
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
                  onChange={(event) => change({ ...typed, [key]: event.target.value })}
                  onKeyDown={(event) => {
                    if (values[key] || !acceptsExample(event)) return;
                    event.preventDefault();
                    change({ ...typed, [key]: (held ?? example)[index]! });
                  }}
                />
                {!values[key] && (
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
    </section>
  );
}
