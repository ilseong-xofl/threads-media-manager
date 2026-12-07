import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DailyPersona } from '../shared/daily';
import { IMAGE_FIELDS, type ImageStudioView, type PersonaImages } from '../shared/persona-images';
import { PersonDialog } from './PersonDialog';
import { PersonaPlacesDialog } from './PersonaPlacesDialog';
import { PlaceDialog } from './PlaceDialog';
import { PostImagesDialog } from './PostImagesDialog';
import {
  emptyImageDraft,
  emptyImageStudio,
  IMAGE_EXAMPLES,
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
    description: '',
    front: 'threads-daily://file/f',
    face: 'threads-daily://file/c',
    profile: 'p',
  },
  places: [{ id: 'place', name: '안방 문 앞', url: 'threads-daily://file/d' }],
};
const candidate = (id: string, face: string | null = null, profile: string | null = null) => ({
  id,
  url: id,
  views: { face, profile },
});
const daily = { writing: false, describing: null } as unknown as DailyState;
const images = (studio: Partial<ImageStudioView> = {}, draft: Partial<ImageDraft> = {}) =>
  ({
    problem: null,
    running: studio.running ?? 0,
    of: () => saved,
    studio: () => ({ ...emptyImageStudio('persona'), ...studio }),
    draft: () => ({ ...emptyImageDraft, ...draft }),
  }) as unknown as PersonaImagesState;
const actions = { persona, daily, onSaved: vi.fn(), onClose: vi.fn() };
const button = (html: string, name: string) =>
  html.match(new RegExp(`<button[^>]*>(?:<svg.*?</svg>)?${name}</button>`))?.[0] ?? null;

it('has an example for every item of every form', () => {
  for (const kind of ['person', 'place', 'image'] as const)
    for (const example of IMAGE_EXAMPLES[kind])
      expect(example).toHaveLength(IMAGE_FIELDS[kind].length);
});

it('tells no person apart from a list that is not known, and from a persona the server lacks', () => {
  const state = (...args: [PersonaImages[] | null, string | null]) =>
    personaImageState(persona, ...args).kind;
  expect(state(null, null)).toBe('loading');
  expect(state(null, '연결할 수 없습니다.')).toBe('failed');
  expect(state([], null)).toBe('none');
  expect(state([{ ...saved, person: null }], null)).toBe('none');
  expect(state([saved], null)).toBe('ready');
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
  const people = [candidate('a'), candidate('b', 'face', 'profile'), candidate('c', 'face')];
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

it('shows the saved photos, the places and a way to add one', () => {
  const html = renderToStaticMarkup(
    createElement(PersonaPlacesDialog, {
      persona,
      images: images(),
      onPerson: vi.fn(),
      onAddPlace: vi.fn(),
      onClose: vi.fn(),
    }),
  );
  for (const text of ['전신 앞', '얼굴 앞', '얼굴 옆', '안방 문 앞', '＋ 장소 추가'])
    expect(html).toContain(text);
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
