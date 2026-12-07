import { useEffect, useState, type KeyboardEvent } from 'react';

/** Matches the length of the `daily-hint` animation in daily.css. */
const HINT_CYCLE_MS = 4000;

/** The example the empty fields of a form show; it moves on each time the hint fades out. */
export function useExample<T>(examples: readonly T[], active: boolean): T {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!active || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(
      () => setIndex((value) => (value + 1) % examples.length),
      HINT_CYCLE_MS,
    );
    return () => window.clearInterval(timer);
  }, [active, examples]);
  return examples[index]!;
}

/**
 * Example text over an empty field (2026-11-17, after Suno's create form). It fades in and out
 * until the field takes focus; then the example seen last stays as a placeholder that Tab accepts.
 */
export function DailyHint({
  moving,
  held,
  cycle,
}: {
  moving: string;
  held: string;
  cycle: string;
}) {
  return (
    <>
      <span className="daily-hint daily-hint-moving" aria-hidden="true">
        {/* The key changes with each example so the animation starts over. */}
        <span key={cycle} className="daily-hint-text">
          {moving}
        </span>
      </span>
      <span className="daily-hint daily-hint-held" aria-hidden="true">
        {held}
        <span className="daily-hint-key">Tab</span>
      </span>
    </>
  );
}

/** Tab alone accepts the example; with a modifier it keeps its usual meaning. */
export const acceptsExample = (event: KeyboardEvent) =>
  event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
