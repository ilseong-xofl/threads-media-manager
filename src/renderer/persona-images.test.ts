import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DailyPersona } from '../shared/daily';
import {
  currentWays,
  imageFields,
  START_WAYS,
  type ImageStudioView,
  type ImageWays,
  type PersonaImages,
} from '../shared/persona-images';
import { PersonDialog } from './PersonDialog';
import { PersonaPlacesDialog } from './PersonaPlacesDialog';
import { PlaceDialog } from './PlaceDialog';
import { PostImagesDialog } from './PostImagesDialog';
import { ImageTextDialog } from './persona-image-parts';
import {
  emptyImageDraft,
  emptyImageStudio,
  imageExamples,
  limitTime,
  personaImageState,
  personItems,
  placeCrop,
  shelfSlides,
  type ImageDraft,
} from './persona-image-model';
import type { DailyState } from './use-daily';
import type { PersonaImagesState } from './use-persona-images';

const persona: DailyPersona = {
  id: 'persona',
  name: '미카',
  accountId: 'account',
  language: 'ja',
  description: '',
  createdAt: '2026-12-07T00:00:00.000Z',
};
const saved: PersonaImages = {
  personaId: 'persona',
  person: {
    concept: 'full',
    description: '',
    photos: [
      { role: 'front', url: 'threads-daily://file/f' },
      { role: 'side', url: 'threads-daily://file/c' },
      { role: 'back', url: 'threads-daily://file/b' },
    ],
  },
  places: [{ id: 'place', name: '안방 문 앞', url: 'threads-daily://file/d' }],
};
/** The same persona with a person seen from above; its places are still saved. */
const above: PersonaImages = {
  ...saved,
  person: { concept: 'air', description: '', photos: [{ role: 'top', url: 't' }] },
};
const candidate = (id: string, side: string | null = null, back: string | null = null) => ({
  id,
  concept: 'full' as const,
  url: id,
  views: { side, back },
});
const daily = { writing: false, describing: null } as unknown as DailyState;
const NOW = new Date(2026, 11, 7, 20).getTime();
const images = (
  studio: Partial<ImageStudioView> = {},
  draft: Partial<ImageDraft> = {},
  kept = saved,
) =>
  ({
    problem: null,
    running: studio.running ?? 0,
    ways: studio.ways ?? START_WAYS,
    now: NOW,
    of: () => kept,
    studio: () => ({ ...emptyImageStudio('persona'), ...studio }),
    draft: () => ({ ...emptyImageDraft, ...draft }),
  }) as unknown as PersonaImagesState;
const actions = { persona, daily, onSaved: vi.fn(), onClose: vi.fn() };
const button = (html: string, name: string) =>
  html.match(new RegExp(`<button[^>]*>(?:<svg.*?</svg>)?${name}</button>`))?.[0] ?? null;

it('has an example for every item of every form', () => {
  for (const kind of ['person', 'place', 'image'] as const)
    for (const concept of ['air', 'full'] as const)
      for (const example of imageExamples(kind, concept)) {
        expect(example).toHaveLength(imageFields(kind, concept).length);
        for (const value of example) expect(value.split(',').length).toBeLessThanOrEqual(2);
      }
});

it('says when the subscription works again, and is back as at the start from then on', () => {
  expect(limitTime(new Date(2026, 11, 7, 21, 40).getTime(), NOW)).toBe('오후 9:40');
  expect(limitTime(new Date(2026, 11, 9, 9, 5).getTime(), NOW)).toBe('12월 9일 오전 9:05');
  const ways = { until: NOW, api: true };
  expect(currentWays(ways, NOW - 1)).toBe(ways);
  expect(currentWays(ways, NOW)).toEqual({ until: null, api: false });
});

it('tells no person apart from a list that is not known, and from a persona the server lacks', () => {
  const state = (...args: [PersonaImages[] | null, string | null]) =>
    personaImageState(persona, ...args).kind;
  expect(state(null, null)).toBe('loading');
  expect(state(null, '연결할 수 없습니다.')).toBe('failed');
  expect(state([], null)).toBe('none');
  expect(state([{ ...saved, person: null }], null)).toBe('none');
  expect(state([saved], null)).toBe('ready');
  expect(personaImageState(persona, [above], null)).toEqual({ kind: 'ready', air: true });
  expect(personaImageState({ ...persona, synced: false }, [], null)).toMatchObject({
    message: expect.stringContaining('서버에 아직 저장되지 않은 페르소나입니다.'),
  });
});

it('starts a place from the middle 9:16 of a photo, or from all of one that is 9:16', () => {
  expect(placeCrop({ width: 640, height: 480 })).toEqual({ x: 185, y: 0, width: 270, height: 480 });
  expect(placeCrop({ width: 450, height: 1000 })).toEqual({
    x: 0,
    y: 100,
    width: 450,
    height: 800,
  });
  expect(placeCrop({ width: 1152, height: 2048 })).toMatchObject({ width: 1152, height: 2048 });
});

it('fills the person form with the saved description, and the rest from the persona', () => {
  const known = { ...persona, description: '나이: 27세\n직업: 회사원' };
  const described = (description: string) =>
    personItems(known, { ...saved, person: { ...saved.person!, description } });
  expect(described('성별: 여성\n나이: 32세\n키: 158cm\n머리 색: 검은색: 윤기')).toEqual({
    gender: '여성',
    age: '32세',
    height: '158cm',
    hairColor: '검은색: 윤기',
  });
  // A person made from an uploaded photo has no description.
  expect(described('')).toEqual({ gender: '여성', age: '27세' });
  expect(personItems(persona, null)).toEqual({ gender: '여성' });
});

it('asks for a choice first, and saves a person only with both angles', () => {
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(createElement(PersonDialog, { ...actions, images: images(...args) }));
  const start = render();
  expect(start).toContain('미카 · 인물 정하기');
  expect(button(start, '후보 만들기')).not.toContain('disabled');
  expect(start).not.toContain('다른 각도');
  // Only a window opened from another one has somewhere to go back to.
  expect(start).not.toContain('뒤로 가기');
  expect(
    renderToStaticMarkup(
      createElement(PersonDialog, { ...actions, images: images(), again: true }),
    ),
  ).toContain('aria-label="뒤로 가기"');
  expect(start).toContain('성별:</span><span>여성</span>');
  const known = { ...persona, description: '나이: 27세' };
  expect(
    renderToStaticMarkup(
      createElement(PersonDialog, { ...actions, persona: known, images: images() }),
    ),
  ).toContain('value="27세"');
  const people = [candidate('a'), candidate('b', 'side', 'back'), candidate('c', 'side')];
  expect(render({ people })).toContain('3명 · 마음에 드는 사람을 누르세요');
  expect(button(render({ people }, { personId: 'b' }), '저장')).not.toContain('disabled');
  // One angle could not be made: it is asked for again with the same button.
  const half = render({ people }, { personId: 'c' });
  expect(button(half, '저장')).toContain('disabled');
  expect(button(half, '다른 각도 만들기')).not.toContain('disabled');
  // Angles under way keep their person chosen.
  const making = render(
    { people, jobs: [{ id: 'job', kind: 'view', target: 'a' }] },
    { personId: 'b' },
  );
  expect(making.match(/aria-label="만드는 중"/g)).toHaveLength(2);
  expect(making).toMatch(/aria-checked="true" aria-label="후보 1"/);
  expect(making).toMatch(/aria-label="후보 2"[^>]*disabled/);
});

it('shows each concept its own candidates, and saves a person from above as soon as it is chosen', () => {
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(createElement(PersonDialog, { ...actions, images: images(...args) }));
  const people = [{ ...candidate('a'), concept: 'air' as const }, candidate('b')];
  const checked = (html: string) => html.match(/aria-checked="true"[^>]*><b>([^<]*)/)?.[1] ?? null;
  // A persona with a person starts from its concept, a new one from above.
  expect(checked(render())).toBe('전신샷');
  expect(checked(render({}, {}, { ...saved, person: null }))).toBe('항공샷');
  const air = render({ people }, { concept: 'air', personId: 'a' });
  expect(air).toContain('1명');
  expect([air.includes('얼굴:'), air.includes('다른 각도')]).toEqual([false, false]);
  expect(button(air, '저장')).not.toContain('disabled');
  const full = render({ people }, { personId: 'a' });
  expect(full).toContain('1명 · 마음에 드는 사람을 누르세요');
  expect([full.includes('얼굴:'), full.includes('다른 각도')]).toEqual([true, true]);
  // One being made for the other concept shows there, and holds up this one.
  const making = render({ jobs: [{ id: 'job', kind: 'person', target: null, concept: 'air' }] });
  expect(making).not.toContain('aria-label="만드는 중"');
  expect(button(making, '만드는 중…')).toContain('disabled');
});

it('offers the API only after ChatGPT did not work, and says until when that is', () => {
  const note =
    '내 구독으로 만들 수 있는 만큼 다 만들었습니다. 오후 9:40부터 다시 만들 수 있습니다.';
  const until = new Date(2026, 11, 7, 21, 40).getTime();
  const people = [candidate('a')];
  const places = [{ id: 'p', url: 'p', place: '', preview: null }];
  const state = (ways: ImageWays) => {
    const state = images({ ways, people, places }, { personId: 'a', placeId: 'p' });
    const [post, person, place] = [PostImagesDialog, PersonDialog, PlaceDialog].map((dialog) =>
      renderToStaticMarkup(
        createElement(dialog as typeof PostImagesDialog, {
          ...actions,
          images: state,
          onAddPlace: vi.fn(),
        }),
      ),
    );
    const on = (html: string, name: string) => !button(html, name)!.includes('disabled');
    return {
      made: [on(post, '이미지 만들기'), on(person, '후보 만들기'), on(person, '다른 각도 만들기')],
      api: on(post, 'API로 만들기'),
      angles: person.match(/API로 만들기/g)!.length,
      person: button(place, 'API로 인물 포함하기') !== null,
      check: !/type="checkbox"[^>]*disabled/.test(place),
      told: [post, person, place].map((html) => html.includes(note)),
    };
  };
  const all = [true, true, true];
  const none = [false, false, false];
  expect(state(START_WAYS)).toEqual({
    made: all,
    api: false,
    angles: 1,
    person: false,
    check: true,
    told: none,
  });
  expect(state({ until: null, api: true })).toEqual({
    made: all,
    api: true,
    angles: 2,
    person: true,
    check: true,
    told: none,
  });
  expect(state({ until, api: true })).toEqual({
    made: none,
    api: true,
    angles: 2,
    person: true,
    check: false,
    told: all,
  });
  for (const [ways, buttons] of [
    [START_WAYS, [null, true]],
    [{ until: null, api: true }, [true, true]],
    [{ until, api: true }, [true, false]],
  ] as const) {
    const html = renderToStaticMarkup(
      createElement(ImageTextDialog, {
        title: '포즈 변경',
        label: '',
        placeholder: '',
        action: '이미지 만들기',
        limit: 200,
        images: images({ ways }),
        onSubmit: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(
      ['API로 만들기', '이미지 만들기'].map(
        (name) => button(html, name) && !button(html, name)!.includes('disabled'),
      ),
    ).toEqual(buttons);
    expect(html.includes(note)).toBe(ways.until !== null);
  }
});

it('names a place before it is saved, and offers the person only on a chosen one', () => {
  const places = [{ id: 'a', url: 'a', place: '안방 문 앞', preview: null }];
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(createElement(PlaceDialog, { ...actions, images: images(...args) }));
  expect(render({ places })).toContain('aria-label="뒤로 가기"');
  expect(render({ places })).not.toContain('인물 포함');
  const chosen = render({ places }, { placeId: 'a' });
  expect(chosen).toContain('인물 포함');
  expect(button(chosen, '저장')).toContain('disabled');
  expect(button(render({ places }, { placeId: 'a', placeName: '안방' }), '저장')).not.toContain(
    'disabled',
  );
});

it('shows the saved photos, the places and a way to add one; from above only the photo', () => {
  const render = (kept: PersonaImages) =>
    renderToStaticMarkup(
      createElement(PersonaPlacesDialog, {
        persona,
        images: images({}, {}, kept),
        onPerson: vi.fn(),
        onAddPlace: vi.fn(),
        onClose: vi.fn(),
      }),
    );
  const html = render(saved);
  for (const text of ['미카 · 인물·장소', '정면', '측면', '후면', '안방 문 앞', '＋ 장소 추가'])
    expect(html).toContain(text);
  expect(render(above)).toContain('미카 · 인물<');
  expect(render(above)).not.toContain('장소');
});

it('shows an image being made where it will be', () => {
  const image = (id: string, loaded = false) => ({ id, url: id, loaded });
  const job = (id: string, target: string | null) =>
    ({ id, kind: 'image', target, shelf: 'ai' }) as const;
  const studio: ImageStudioView = {
    ...emptyImageStudio('persona'),
    images: { ai: [image('a'), image('b')], photo: [image('c', true)] },
    jobs: [job('new', null), job('pose', 'a'), { id: 'x', kind: 'place', target: null }],
  };
  expect(shelfSlides(studio, 'ai').map((slide) => slide.id)).toEqual(['a', 'pose', 'b', 'new']);
  expect(shelfSlides(studio, 'photo').map((slide) => slide.id)).toEqual(['c']);
});

it('numbers the chosen images, and makes a draft only with one', () => {
  const ai = ['a', 'b', 'c'].map((id) => ({ id, url: id, loaded: false }));
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(
      createElement(PostImagesDialog, { ...actions, images: images(...args), onAddPlace: vi.fn() }),
    );
  const start = render();
  for (const text of ['미카 · 이미지 생성', '직접 입력', '안방 문 앞', '장소 추가', '가리지 않기'])
    expect(start).toContain(text);
  expect(button(start, '이미지 만들기')).not.toContain('disabled');
  expect(button(start, '초안 만들기')).toContain('disabled');
  // Seen from above there is a ground instead of a place, and no face to hide.
  const floor = render({}, {}, above);
  expect(floor).toMatch(/aria-pressed="true"><span><img[^>]*><\/span><b>아스팔트/);
  for (const text of ['바닥', '보도블록', '횡단보도', '직접 입력']) expect(floor).toContain(text);
  for (const text of ['장소', '안방 문 앞', '얼굴 가리기']) expect(floor).not.toContain(text);
  const shown = { images: { ai, photo: [] } };
  expect(render(shown)).toContain('3장 · 게시글에 올릴 사진을 누르세요');
  // An image that is gone no longer counts.
  const picked = render(shown, { picks: { ai: ['gone', 'c', 'a'], photo: [] } });
  expect(picked).toContain('고른 사진 2장');
  expect(picked.match(/persona-image-tick">[^<]*/g)).toEqual(
    ['2', '', '1'].map((order) => `persona-image-tick">${order}`),
  );
  expect(button(picked, '초안 만들기')).not.toContain('disabled');
  const full = render({ ...shown, running: 4 });
  expect(button(full, '이미지 만들기')).toContain('disabled');
  expect(button(full, '포즈 변경')).toContain('disabled');
  expect(button(full, '저장')).not.toContain('disabled');
});
