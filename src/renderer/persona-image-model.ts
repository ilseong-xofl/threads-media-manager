import type { DailyPersona } from '../shared/daily';
import {
  IMAGE_FIELDS,
  describedItems,
  PERSON_GENDER,
  personaItems,
  START_WAYS,
  type FaceHide,
  type ImageFormKind,
  type ImageItems,
  type ImageJob,
  type ImageShelf,
  type ImageShot,
  type ImageStudioView,
  type PersonaImages,
  type PhotoCrop,
  type PostImage,
} from '../shared/persona-images';
import asphalt from './assets/floor-asphalt.jpg';
import crosswalk from './assets/floor-crosswalk.jpg';
import paving from './assets/floor-paving.jpg';
import { fitCrop, integerCrop, type Size } from './crop-model';

/**
 * The examples the empty items show, in the order of `IMAGE_FIELDS`. The people are mothers in
 * their thirties and forties, the personas this is for, and their clothes are the close-fitting
 * ones of stylish accounts (2026-12-07). Each example has one comma at most.
 */
export const IMAGE_EXAMPLES: Record<ImageFormKind, string[][]> = {
  person: [
    [
      '여성',
      '34세',
      '일본인',
      '158cm',
      '볼륨감 있는 탄탄한 몸매',
      '고양이상, 올라간 눈꼬리의 무쌍',
      '밝은 톤',
      '가슴까지',
      '생머리, 옆으로 넘긴 앞머리',
      '검은색',
    ],
    [
      '여성',
      '38세',
      '한국인',
      '164cm',
      '볼륨감 있는 탄탄한 몸매',
      '강아지상, 통통한 볼에 보조개',
      '중간 톤',
      '턱선까지',
      '끝이 안으로 말린 단발',
      '짙은 갈색',
    ],
    [
      '여성',
      '43세',
      '미국인',
      '170cm',
      '볼륨감 있는 탄탄한 몸매',
      '각진 턱의 시크한 얼굴, 눈 밑 점',
      '햇볕에 그을린 톤',
      '어깨까지',
      '자연스러운 곱슬',
      '금발',
    ],
  ],
  place: [
    [
      '현관문 앞',
      '오래된 아파트',
      '닫힌 회색 현관문, 검은 손잡이',
      '없음',
      '흰 벽지',
      '회색 타일',
      '우산 1개',
      '현관 천장 조명',
    ],
    [
      '드레스룸 문 앞',
      '새로 지은 아파트',
      '반쯤 열린 흰 문',
      '안쪽에 걸린 옷이 조금 보임',
      '크림색 벽지',
      '밝은 나무 바닥',
      '없음',
      '부드러운 실내 조명',
    ],
    [
      '복도 끝 벽 앞',
      '조용한 호텔',
      '나무 벽, 벽 조명',
      '없음',
      '베이지 벽',
      '무늬 카펫',
      '없음',
      '노란 벽 조명',
    ],
  ],
  image: [
    [
      '와인색 새틴 슬립 원피스',
      '누드톤 힐',
      '얇은 금목걸이',
      '누드톤',
      '한쪽 다리를 앞으로',
      '작은 검은 가방',
    ],
    [
      '베이지 골지 니트, 검은 미니스커트',
      '검은 롱부츠',
      '작은 금 귀걸이',
      '짙은 빨강',
      '몸을 살짝 옆으로 돌림',
      '어깨에 걸친 코트',
    ],
    [
      '검은 크롭 자켓, 부츠컷 청바지',
      '앞코가 뾰족한 부츠',
      '얇은 은목걸이',
      '연한 베이지',
      '한 손을 허리에 올림',
      '얇은 가죽 벨트',
    ],
  ],
};

/** Those of an image from above: one hand holds the phone, so only the other and the legs pose. */
export const AIR_EXAMPLES: string[][] = [
  [
    '흰색 퍼 자켓, 회색 골지 탱크탑',
    '앞코가 뾰족한 검은 부츠',
    '얇은 은목걸이',
    '누드톤',
    '자켓 끝을 살짝 잡음',
    '스터드 벨트',
  ],
  [
    '갈색 스웨이드 자켓, 검은 미니스커트',
    '검은 롱부츠',
    '가는 은반지',
    '짙은 빨강',
    '한 손을 허리에 올림',
    '얇은 검은 스타킹',
  ],
  [
    '회색 크롭 후드집업, 검은 부츠컷 레깅스',
    '베이지 어그 부츠',
    '얇은 금목걸이',
    '연한 베이지',
    '한쪽 다리를 앞으로',
    '아이스커피를 들고 있음',
  ],
];

/** The ground of a photo from above; its name is what the server gets. */
export const FLOORS = [
  { name: '아스팔트', url: asphalt },
  { name: '보도블록', url: paving },
  { name: '횡단보도', url: crosswalk },
];

/** When the subscription works again: the time alone for today. */
export function limitTime(until: number, now: number): string {
  const date = new Date(until);
  const time = date.toLocaleTimeString('ko-KR', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.getMonth() + 1}월 ${date.getDate()}일 ${time}`;
}

/** What staff typed and chose for a persona's images, kept while the board is open. */
export interface ImageDraft {
  items: Record<ImageFormKind, ImageItems>;
  /** The candidates pressed last. */
  personId: string | null;
  placeId: string | null;
  /** The name of the place to save: of a candidate, and of the uploaded photo. */
  placeName: string;
  photoName: string;
  /** How an image for a post is taken. What was chosen for the other way stays. */
  shot: ImageShot;
  /** `full`: at a saved place, or at the typed one, and how the face is hidden. */
  spotId: string | null;
  spotText: string;
  hide: FaceHide;
  hideText: string;
  /** `air`: one of `FLOORS`, or the typed ground when null. */
  floor: string | null;
  floorText: string;
  /** The images chosen for a draft, in the order pressed. */
  picks: Record<ImageShelf, string[]>;
}
export const emptyImageDraft: ImageDraft = {
  items: { person: {}, place: {}, image: {} },
  personId: null,
  placeId: null,
  placeName: '',
  photoName: '',
  shot: 'full',
  spotId: null,
  spotText: '',
  hide: 'phone',
  hideText: '',
  floor: FLOORS[0]!.name,
  floorText: '',
  picks: { ai: [], photo: [] },
};
export const emptyImageStudio = (personaId: string): ImageStudioView => ({
  personaId,
  people: [],
  places: [],
  placePhoto: null,
  images: { ai: [], photo: [] },
  jobs: [],
  running: 0,
  ways: START_WAYS,
});

/** A studio with the people of the one that arrived last: every persona shares them. */
export function withPeople(studio: ImageStudioView, last: ImageStudioView): ImageStudioView {
  const ofPeople = ({ kind }: ImageJob) => kind === 'person' || kind === 'view';
  return {
    ...studio,
    people: last.people,
    jobs: [...studio.jobs.filter((job) => !ofPeople(job)), ...last.jobs.filter(ofPeople)],
  };
}

/** A shelf's images with the ones being made, where each will be; those have no image yet. */
export function shelfSlides(
  { images, jobs }: ImageStudioView,
  shelf: ImageShelf,
): { id: string; image: PostImage | null }[] {
  const made = images[shelf];
  const making = jobs.filter((job) => job.kind === 'image' && job.shelf === shelf);
  const slide = ({ id }: ImageJob) => ({ id, image: null });
  return [
    ...made.flatMap((image) => [
      { id: image.id, image },
      ...making.filter((job) => job.target === image.id).map(slide),
    ]),
    ...making.filter((job) => !made.some((image) => image.id === job.target)).map(slide),
  ];
}

export type PersonaImageState =
  { kind: 'loading' } | { kind: 'none' } | { kind: 'ready' } | { kind: 'failed'; message: string };

/** What the head of a column in image mode shows: no person yet is not the same as not knowing. */
export function personaImageState(
  persona: DailyPersona,
  saved: PersonaImages[] | null,
  problem: string | null,
): PersonaImageState {
  if (persona.synced === false)
    return {
      kind: 'failed',
      message: '서버에 아직 저장되지 않은 페르소나입니다. 저장되면 이미지를 만들 수 있습니다.',
    };
  if (problem) return { kind: 'failed', message: problem };
  if (!saved) return { kind: 'loading' };
  const person = saved.find((item) => item.personaId === persona.id)?.person;
  return { kind: person ? 'ready' : 'none' };
}

/** What the person form starts from: the saved person's items over what the persona decides. */
export const personItems = (persona: DailyPersona, saved: PersonaImages | null): ImageItems => ({
  ...personaItems(persona.description),
  ...describedItems(saved?.person?.description ?? ''),
  gender: PERSON_GENDER,
});

/** The person form as a chosen candidate was made, with what it left empty left empty. */
export const candidateItems = (description: string): ImageItems => ({
  ...Object.fromEntries(IMAGE_FIELDS.person.map(({ key }) => [key, ''])),
  ...describedItems(description),
  gender: PERSON_GENDER,
});

/** The part of an uploaded photo a place starts from: 9:16, in the middle. */
export const placeCrop = (photo: Size): PhotoCrop => integerCrop(fitCrop(photo, 9 / 16), photo);
export const sameCrop = (a: PhotoCrop, b: PhotoCrop) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
