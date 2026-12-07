import type { PersonaImageState } from './persona-image-model';
import { StudioPhoto } from './persona-image-parts';
import './persona-images.css';

/**
 * The person and places under a persona's description, in image mode (2026-12-07). Nothing shows
 * before there is a person, except why that is not known; the button below then reads again.
 */
export function PersonaImageRow({
  state,
  onPlaces,
}: {
  state: PersonaImageState;
  onPlaces(): void;
}) {
  if (state.kind === 'loading' || state.kind === 'none') return null;
  if (state.kind !== 'ready')
    return (
      <p className="persona-image-problem" role="status">
        {state.kind === 'failed'
          ? state.message
          : '서버에 아직 저장되지 않은 페르소나입니다. 저장되면 이미지를 만들 수 있습니다.'}
      </p>
    );
  return (
    <div className="persona-image-row">
      <span className="persona-image-thumb">
        <StudioPhoto url={state.face} />
      </span>
      <p>
        <strong>인물 있음</strong>
        장소 {state.places}곳
      </p>
      <button type="button" onClick={onPlaces}>
        인물·장소
      </button>
    </div>
  );
}
