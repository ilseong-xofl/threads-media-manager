import { Children, createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DailyPersona } from '../shared/daily';
import {
  IMAGE_FIELDS,
  type ImageFormKind,
  type ImageStudioView,
  type PersonaImages,
} from '../shared/persona-images';
import { ImageItemsForm } from './ImageItemsForm';
import { PersonDialog } from './PersonDialog';
import { PersonaPlacesDialog } from './PersonaPlacesDialog';
import { PlaceDialog } from './PlaceDialog';
import { PostImagesDialog } from './PostImagesDialog';
import { CandidateDeleteDialog, ImageDetailDialog } from './persona-image-parts';
import {
  AIR_EXAMPLES,
  emptyImageDraft,
  emptyImageStudio,
  IMAGE_EXAMPLES,
  personaImageState,
  withShared,
  type ImageDraft,
} from './persona-image-model';
import type { DailyState } from './use-daily';
import { reportImageResult, type PersonaImagesState } from './use-persona-images';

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
    photos: [
      { role: 'front', url: 'threads-daily://file/f' },
      { role: 'side', url: 'threads-daily://file/c' },
      { role: 'face', url: 'threads-daily://file/b' },
    ],
  },
  places: [{ id: 'place', name: '안방 문 앞', url: 'threads-daily://file/d' }],
};
const candidate = (id: string, side: string | null = null, face: string | null = null) => ({
  id,
  url: id,
  description: '성별: 여성',
  views: { side, face },
});
const place = (id: string, description = '') => ({ id, url: id, description });
const image = (id: string, mediaId?: string) => ({ id, url: id, description: '', mediaId });
const daily = {
  view: { posts: [{ media: [{ id: 'attached' }] }] },
} as unknown as DailyState;
const images = (studio: Partial<ImageStudioView> = {}, draft: Partial<ImageDraft> = {}) =>
  ({
    problem: null,
    of: () => saved,
    studio: () => ({ ...emptyImageStudio('persona'), ...studio }),
    draft: () => ({ ...emptyImageDraft, ...draft }),
  }) as unknown as PersonaImagesState;
const actions = { persona, onSaved: vi.fn(), onClose: vi.fn() };
const button = (html: string, name: string) =>
  html.match(new RegExp(`<button[^>]*>(?:<svg.*?</svg>)?${name}</button>`))?.[0] ?? null;

it('has an example for every item of every form', () => {
  for (const kind of ['person', 'place', 'image'] as const)
    for (const example of [...IMAGE_EXAMPLES[kind], ...(kind === 'image' ? AIR_EXAMPLES : [])]) {
      expect(example).toHaveLength(IMAGE_FIELDS[kind].length);
      for (const value of example) expect(value.split(',').length).toBeLessThanOrEqual(2);
    }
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

it('shows what a person, a place or an image was made with, without what was left empty', () => {
  const render = (kind: ImageFormKind, description: string) =>
    renderToStaticMarkup(createElement(ImageDetailDialog, { kind, description, onClose: vi.fn() }));
  const html = render('person', '성별: 여성\n키: 158cm\n머리 색: 검은색: 윤기');
  for (const text of ['인물 설명', '<span>158cm</span>', '<span>검은색: 윤기</span>'])
    expect(html).toContain(text);
  expect(html).not.toContain('나이:');
  const spot = render('place', '바로 뒤: 회색 현관문');
  for (const text of ['장소 설명', '바로 뒤:', '<span>회색 현관문</span>'])
    expect(spot).toContain(text);
  const post = render('image', '찍는 방식: 전신샷\n얼굴 가리기: 직접 입력 (꽃다발)\n의상: 니트');
  for (const text of ['이미지 설명', '전신샷', '직접 입력 (꽃다발)', '<span>니트</span>'])
    expect(post).toContain(text);
  expect(post).not.toContain('포즈:');
  expect(render('place', '')).toContain('설명을 비워 두고 만든 후보입니다.');
});

it('starts with the first candidate, and saves a person only with both angles', () => {
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(createElement(PersonDialog, { ...actions, images: images(...args) }));
  const start = render();
  expect(start).toContain('미카 · 인물 정하기');
  expect(button(start, '이미지 생성')).not.toContain('disabled');
  for (const text of ['다른 각도', 'AI 생성', 'role="tab"']) expect(start).not.toContain(text);
  // Only a window opened from another one has somewhere to go back to.
  expect(start).not.toContain('뒤로 가기');
  expect(
    renderToStaticMarkup(
      createElement(PersonDialog, { ...actions, images: images(), again: true }),
    ),
  ).toContain('aria-label="뒤로 가기"');
  expect(start).toContain('성별:</span><span>여성</span>');
  expect(start).toContain('얼굴:');
  // Neither the persona nor its saved person fills the form.
  expect(start).toContain('aria-label="초기화"');
  expect(start).not.toMatch(/value="[^"]/);
  const people = [candidate('a'), candidate('b', 'side', 'face'), candidate('c', 'side')];
  const all = render({ people });
  for (const text of [
    '3명</span>',
    '옆면</span>',
    '얼굴 확대</span>',
    '후보 1 정보',
    '후보 1 확대',
    '후보 1 삭제',
  ])
    expect(all).toContain(text);
  expect(button(render({ people }, { personId: 'b' }), '저장')).not.toContain('disabled');
  // The first one is chosen at the start, and once the chosen one was deleted.
  expect(all).toMatch(/aria-checked="true" aria-label="후보 1"/);
  expect(render({ people }, { personId: 'gone' })).toBe(all);
  // One angle could not be made: it is asked for again with the same button.
  const half = render({ people }, { personId: 'c' });
  expect(button(half, '저장')).toContain('disabled');
  expect(button(half, '다른 각도 만들기')).not.toContain('disabled');
});

it('takes the people and places from the studio that arrived last', () => {
  const studio: ImageStudioView = {
    ...emptyImageStudio('persona'),
    people: [candidate('old')],
    places: [place('old')],
    images: [image('own')],
  };
  const last: ImageStudioView = {
    ...emptyImageStudio('other'),
    people: [candidate('a')],
    places: [place('a')],
    images: [image('theirs')],
  };
  expect(withShared(studio, last)).toEqual({
    ...studio,
    people: last.people,
    places: last.places,
  });
});

it('starts with the first place and its name, and saves one only with a name', () => {
  const places = [
    place('a', '장소: 안방 문 앞\n벽: 흰 벽'),
    place('b', `장소: ${'가'.repeat(50)}`),
  ];
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(createElement(PlaceDialog, { ...actions, images: images(...args) }));
  const start = render();
  for (const text of [
    'aria-label="뒤로 가기"',
    'aria-label="초기화"',
    '만든 후보가 여기에 쌓입니다.',
  ])
    expect(start).toContain(text);
  for (const text of ['AI 생성', 'role="tab"', '장소 이름']) expect(start).not.toContain(text);
  expect(start).not.toMatch(/value="[^"]/);
  expect(button(start, '저장')).toContain('disabled');
  const all = render({ places });
  for (const text of [
    '2곳</span>',
    '후보 1 정보',
    '후보 1 확대',
    '후보 2 삭제',
    'value="안방 문 앞"',
  ])
    expect(all).toContain(text);
  expect(all).toMatch(/aria-checked="true" aria-label="후보 1"/);
  expect(button(all, '저장')).not.toContain('disabled');
  // Once the chosen one was deleted, neither it nor the name typed for it counts.
  expect(render({ places }, { placeId: 'gone', placeName: { id: 'gone', name: '집' } })).toBe(all);
  expect(render({ places }, { placeId: 'b' })).toContain(`value="${'가'.repeat(40)}"`);
  expect(render({ places }, { placeName: { id: 'a', name: '집' } })).toContain('value="집"');
  for (const html of [
    render({ places }, { placeName: { id: 'a', name: ' ' } }),
    render({ places: [place('c')] }),
  ])
    expect(button(html, '저장')).toContain('disabled');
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
  for (const text of [
    '인물·장소',
    '상세보기',
    '정면',
    '옆면',
    '얼굴 확대',
    '안방 문 앞',
    '＋ 장소 추가',
  ])
    expect(html).toContain(text);
});

it('numbers the chosen images, and makes a draft only with one', () => {
  const shown = { images: ['a', 'b', 'c'].map((id) => image(id)) };
  const render = (...args: Parameters<typeof images>) =>
    renderToStaticMarkup(
      createElement(PostImagesDialog, {
        ...actions,
        daily,
        images: images(...args),
        onAddPlace: vi.fn(),
      }),
    );
  const start = render();
  for (const text of [
    '미카 · 이미지 생성',
    '직접 입력',
    '안방 문 앞',
    '장소 추가',
    'aria-label="초기화"',
  ])
    expect(start).toContain(text);
  expect(start).not.toContain('AI 생성');
  // From head to toe and behind a phone, until staff choose otherwise.
  expect(start.match(/<button[^>]*image-studio-shot".*?<\/button>/g)).toEqual([
    expect.stringMatching(/aria-checked="true"><b>전신샷/),
    expect.stringMatching(/aria-checked="false"><b>항공샷/),
  ]);
  expect(start).toMatch(
    /aria-checked="true">휴대폰<.*>카메라<.*>모자<.*>뒷모습<.*>가리지 않기<.*>직접 입력</,
  );
  expect(button(start, '이미지 생성')).not.toContain('disabled');
  expect(button(start, '초안 만들기')).toContain('disabled');
  // From above there is a ground instead of a place, and no face to hide.
  const floor = render({}, { shot: 'air' });
  expect(floor).toMatch(/aria-pressed="true"><span><img[^>]*><\/span><b>아스팔트/);
  for (const text of ['바닥', '보도블록', '횡단보도', '직접 입력']) expect(floor).toContain(text);
  for (const text of ['장소', '안방 문 앞', '얼굴 가리기']) expect(floor).not.toContain(text);
  const all = render(shown);
  expect(all).toContain('3장 · 게시글에 올릴 사진을 누르세요');
  for (const name of ['정보', '확대', '포즈 변경', '다운로드', '삭제'])
    expect(all).toMatch(new RegExp(`aria-label="이미지 3 ${name}"`));
  for (const text of ['API', '저장', '불러오기', 'role="tab"']) expect(all).not.toContain(text);
  // One that was deleted no longer counts, and the others are numbered again.
  const picked = render(shown, { picks: ['gone', 'c', 'a'] });
  expect(picked).toContain('고른 사진 2장');
  // Only a chosen photo has a number.
  expect(picked.match(/persona-image-tick">[^<]*/g)).toEqual([
    'persona-image-tick">2',
    'persona-image-tick">1',
  ]);
  expect(button(picked, '초안 만들기')).not.toContain('disabled');
  // One a post has comes last and cannot be chosen; one whose draft is gone can, at its old place.
  const used = render(
    { images: [image('a', 'attached'), image('b', 'removed'), image('c')] },
    { picks: ['a', 'b'] },
  );
  expect(used).toContain('고른 사진 1장');
  expect(used).toMatch(/aria-checked="false" aria-label="이미지 3 사용 중"[^>]*disabled/);
  expect(used).toContain('persona-image-tag">사용 중</span>');
  expect(used).not.toMatch(/aria-label="이미지 3 (정보|확대|포즈 변경|다운로드)"[^>]*disabled/);
  expect(used).toContain('aria-label="이미지 2 삭제"');
  expect(used).toContain('aria-label="이미지 3 다운로드"');
  expect(used).not.toContain('aria-label="이미지 3 삭제"');
  expect(used).toMatch(/aria-checked="true" aria-label="이미지 1"[^>]*><img[^>]*src="b"/);
  expect(used).toMatch(/src="b".*src="c".*src="a"/);
  expect(used.match(/persona-image-tick">[^<]*/g)).toEqual(['persona-image-tick">1']);
});

it('shows an attached outfit in place of the items, which stay as typed', () => {
  const render = (draft: Partial<ImageDraft>) =>
    renderToStaticMarkup(
      createElement(PostImagesDialog, {
        ...actions,
        daily,
        images: images({}, draft),
        onAddPlace: vi.fn(),
      }),
    );
  const items = { ...emptyImageDraft.items, image: { outfit: '베이지 니트' } };
  const outfit = { id: 'outfit', url: 'threads-daily://file/outfit' };
  expect(render({ items })).toContain('value="베이지 니트"');
  for (const shot of ['full', 'air'] as const) {
    const attached = render({ items, outfit, outfitText: '검은색 미니스커트', shot });
    expect(attached).toMatch(/이미지 첨부<\/button><button[^>]*aria-label="초기화"/);
    expect(attached).toContain('src="threads-daily://file/outfit"');
    expect(attached).toMatch(/aria-label="추가 설명"[^>]*value="검은색 미니스커트"/);
    expect(attached).toContain(
      '적은 내용을 먼저 따르고 나머지는 첨부한 이미지대로 만듭니다. 둘 다 없는 것은 AI가 알아서 정합니다.',
    );
    for (const text of ['베이지 니트', '매니큐어:', '비워 둔 항목은'])
      expect(attached).not.toContain(text);
  }
  for (const dialog of [PersonDialog, PlaceDialog])
    expect(
      renderToStaticMarkup(createElement(dialog, { ...actions, images: images({}, { outfit }) })),
    ).not.toMatch(/이미지 첨부|file\/outfit/);
});

it('takes a chosen outfit, keeps it when none is chosen, and resets the photo with its text', async () => {
  const typed = { ...emptyImageDraft.items, image: { outfit: '베이지 니트' } };
  let draft: ImageDraft = { ...emptyImageDraft, items: typed, outfitText: '미니스커트' };
  const state = {
    ...images(),
    draft: () => draft,
    edit: (_id: string, change: (now: ImageDraft) => Partial<ImageDraft>) => {
      draft = { ...draft, ...change(draft) };
    },
    make: (action: () => Promise<unknown>) => action(),
  } as unknown as PersonaImagesState;
  const pickOutfit = vi.fn();
  vi.stubGlobal('window', { threadsMedia: { pickOutfit } });
  /** Presses a button in the heading of the form. */
  const press = async (name: '이미지 첨부' | '초기화') => {
    let form!: ReactElement<{ children: ReactElement<{ children: ReactNode }>[] }>;
    const Form = () =>
      (form = ImageItemsForm({ kind: 'image', label: '', persona, images: state }));
    renderToStaticMarkup(createElement(Form));
    const [, attach, reset] = Children.toArray(form.props.children[0]!.props.children);
    const pressed = name === '초기화' ? reset : attach;
    (pressed as ReactElement<{ onClick(): void }>).props.onClick();
    await new Promise((resolve) => setImmediate(resolve));
  };
  const [coat, dress] = ['coat', 'dress'].map((id) => ({ id, url: id }));
  for (const [picked, shown] of [
    [coat, coat],
    [null, coat],
    [dress, dress],
  ]) {
    pickOutfit.mockResolvedValueOnce({ status: 'ok', problem: null, outfit: picked });
    await press('이미지 첨부');
    expect([draft.outfit, draft.outfitText]).toEqual([shown, '미니스커트']);
  }
  vi.unstubAllGlobals();
  await press('초기화');
  expect([draft.outfit, draft.outfitText, draft.items]).toEqual([null, '', typed]);
  await press('초기화');
  expect(draft.items.image).toEqual({});
});

it('forgets what was typed and chosen as the window of the images closes', () => {
  let draft: ImageDraft = {
    ...emptyImageDraft,
    items: { ...emptyImageDraft.items, image: { outfit: '베이지 니트' } },
    outfit: { id: 'outfit', url: 'outfit' },
    outfitText: '미니스커트',
    shot: 'air',
    picks: ['a'],
  };
  const edit = (_id: string, change: (now: ImageDraft) => Partial<ImageDraft>) => {
    draft = { ...draft, ...change(draft) };
  };
  const onClose = vi.fn();
  let dialog!: ReactElement<{ children: ReactElement<{ onClose(): void }>[] }>;
  const Dialog = () =>
    (dialog = PostImagesDialog({
      persona,
      daily,
      images: { ...images(), draft: () => draft, edit } as PersonaImagesState,
      onAddPlace: vi.fn(),
      onClose,
    }));
  renderToStaticMarkup(createElement(Dialog));
  dialog.props.children[0]!.props.onClose();
  expect(draft).toEqual(emptyImageDraft);
  expect(onClose).toHaveBeenCalledOnce();
});

it('holds the window from the press that makes an image until it is done', () => {
  const making = (studio: Partial<ImageStudioView>, draft?: Partial<ImageDraft>) => ({
    ...actions,
    images: { ...images(studio, draft), making: true },
  });
  const person = renderToStaticMarkup(
    createElement(PersonDialog, {
      ...making({ people: [candidate('a', 'side', 'face')] }),
      again: true,
    }),
  );
  const spot = renderToStaticMarkup(
    createElement(PlaceDialog, making({ places: [place('a', '장소: 안방')] })),
  );
  const post = renderToStaticMarkup(
    createElement(PostImagesDialog, {
      ...making({ images: [image('a')] }, { picks: ['a'] }),
      daily,
      onAddPlace: vi.fn(),
    }),
  );
  for (const [html, names, labels] of [
    [person, ['이미지 생성', '취소', '저장'], ['뒤로 가기', '옆면 재생성', '후보 1 삭제']],
    [spot, ['이미지 생성', '취소', '저장'], ['뒤로 가기', '후보 1 삭제']],
    [
      post,
      ['이미지 생성', '장소 추가', '이미지 첨부', '닫기', '초안 만들기'],
      ['이미지 1 포즈 변경', '이미지 1 삭제'],
    ],
  ] as const) {
    for (const name of names) expect(button(html, name)).toContain('disabled=""');
    for (const label of [...labels, '[^"]* 닫기'])
      expect(html).toMatch(new RegExp(`aria-label="${label}"[^>]*disabled=""`));
  }
});

it('asks before an image is deleted, by its name', () => {
  const html = renderToStaticMarkup(
    createElement(CandidateDeleteDialog, {
      title: '이미지 삭제',
      name: '이미지 2',
      trash: true,
      onDelete: vi.fn(),
      onClose: vi.fn(),
    }),
  );
  for (const text of ['이미지 삭제', '<strong>이미지 2</strong> 사진을 휴지통으로 옮깁니다.'])
    expect(html).toContain(text);
});

it('shows an error toast for a post-processing warning while treating the action as succeeded', () => {
  const notify = vi.fn();
  expect(
    reportImageResult(
      {
        status: 'ok',
        problem: null,
        warning: '이미지 후처리에 실패했습니다. 개발팀에 문의해 주세요.',
      },
      notify,
    ),
  ).toBe(true);
  expect(notify).toHaveBeenCalledWith({
    error: true,
    message: '이미지 후처리에 실패했습니다. 개발팀에 문의해 주세요.',
  });
  notify.mockClear();
  expect(reportImageResult({ status: 'ok', problem: null }, notify)).toBe(true);
  expect(notify).not.toHaveBeenCalled();
  expect(
    reportImageResult(
      { status: 'error', problem: { code: 'ai_cancelled', message: '취소' } },
      notify,
    ),
  ).toBe(false);
  expect(notify).not.toHaveBeenCalled();
});
