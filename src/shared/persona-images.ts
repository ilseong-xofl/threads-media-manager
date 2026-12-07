import type { Problem } from './contracts';
import type { DailyResult } from './daily';

/** Main → renderer: one persona's studio after it changed (`ImageStudioView`). */
export const IMAGE_STUDIO_CHANGED = 'tmm:image-studio:changed';
/** Images made at the same time for one employee (2026-12-07). Only this PC keeps the limit. */
export const IMAGE_JOB_LIMIT = 4;
/** One described item, a typed place, a way to hide the face or a request, in characters. */
export const IMAGE_TEXT_LIMIT = 200;
export const PLACE_NAME_LIMIT = 40;

/** One described item: the key the server takes and the name on screen. */
export interface ImageField {
  key: string;
  label: string;
}
export type ImageItems = Record<string, string>;
/** What an item form describes: the person, a place or a post's image. */
export type ImageFormKind = 'person' | 'place' | 'image';

const fields = (names: Record<string, string>): ImageField[] =>
  Object.entries(names).map(([key, label]) => ({ key, label }));
/** The items of each form, in the order they are shown. */
export const IMAGE_FIELDS: Record<ImageFormKind, ImageField[]> = {
  // Only what never changes about a person; clothes and the like belong to a post's image.
  person: fields({
    gender: '성별',
    age: '나이',
    nationality: '국적',
    height: '키',
    build: '체형',
    face: '얼굴',
    skin: '피부',
    hairLength: '머리 길이',
    hairStyle: '머리 모양',
    hairColor: '머리 색',
  }),
  place: fields({
    place: '장소',
    mood: '분위기',
    behind: '바로 뒤',
    beyond: '문 너머',
    wall: '벽',
    floor: '바닥',
    props: '소품',
    light: '조명',
  }),
  image: fields({
    outfit: '의상',
    shoes: '신발',
    accessories: '액세서리',
    nails: '매니큐어',
    pose: '포즈',
    extra: '그 밖에',
  }),
};

/** What a post's image says for anything left empty. */
export const AI_CHOICE = 'AI가 정함';
/** What a description can hold, in order: a post's image also says how it was taken. */
export const DESCRIBED_FIELDS: Record<ImageFormKind, ImageField[]> = {
  ...IMAGE_FIELDS,
  image: [
    ...fields({ shot: '찍는 방식', place: '장소', ground: '바닥', hide: '얼굴 가리기' }),
    ...IMAGE_FIELDS.image,
  ],
};

/** The items of a candidate or an image read back from its description's `label: value` lines. */
export function describedItems(kind: ImageFormKind, description: string): ImageItems {
  const lines = description.split('\n');
  return Object.fromEntries(
    DESCRIBED_FIELDS[kind].flatMap(({ key, label }) => {
      const line = lines.find((item) => item.startsWith(`${label}:`));
      const value = line?.slice(label.length + 1).trim();
      return value ? [[key, value]] : [];
    }),
  );
}
/** The person of every persona is a woman (2026-12-07, the user's call). */
export const PERSON_GENDER = '여성';

/** The saved person's photos; the role names are the server's. */
export type PersonRole = 'front' | 'side' | 'face';
export type PersonView = 'side' | 'face';
/** The photos a person is saved with, in the order they are shown. */
export const PERSON_ROLES: PersonRole[] = ['front', 'side', 'face'];
export const PERSON_ROLE_LABELS: Record<PersonRole, string> = {
  front: '정면',
  side: '옆면',
  face: '얼굴 확대',
};
/**
 * How a post's image is taken (2026-12-07): from head to toe, or from above with the face out of
 * the picture. Chosen for each image of the same person; the names are the server's.
 */
export type ImageShot = 'full' | 'air';
export const IMAGE_SHOTS: Record<ImageShot, string> = { full: '전신샷', air: '항공샷' };

/** What makes an image: the employee's own ChatGPT, or the server's OpenAI key. */
export type ImageVia = 'subscription' | 'api';
/** Which of the two can be pressed now; the main process decides and keeps it in memory. */
export interface ImageWays {
  /** The subscription is used up until this time (epoch ms); null while it can be used. */
  until: number | null;
  api: boolean;
}
export const START_WAYS: ImageWays = { until: null, api: false };
/** The ways at `now`: once the subscription works again, everything is as at the start. */
export const currentWays = (ways: ImageWays, now: number): ImageWays =>
  ways.until !== null && now >= ways.until ? START_WAYS : ways;

export interface PersonaPlace {
  id: string;
  name: string;
  url: string;
}
/** What the server keeps for one persona. The photos are shown through `threads-daily:`. */
export interface PersonaImages {
  personaId: string;
  person: {
    description: string;
    /** In the order of `PERSON_ROLES`. */
    photos: { role: PersonRole; url: string }[];
  } | null;
  places: PersonaPlace[];
}

export interface PersonCandidate {
  id: string;
  url: string;
  /** The items it was made with. */
  description: string;
  views: Record<PersonView, string | null>;
}
export interface PlaceCandidate {
  id: string;
  url: string;
  /** The items it was made with; empty when none was filled. */
  description: string;
}
export interface PostImage {
  id: string;
  url: string;
  /** How it was taken and the items it was made with. */
  description: string;
  /** Its copy in the last draft made of it; in use while a post has that attachment (2026-12-08). */
  mediaId?: string;
}
/** How a post's image hides the face; the names are the server's. */
export type FaceHide = 'phone' | 'camera' | 'hat' | 'back' | 'none' | 'own';
export const FACE_HIDES: Record<FaceHide, string> = {
  phone: '휴대폰',
  camera: '카메라',
  hat: '모자',
  back: '뒷모습',
  none: '가리지 않기',
  own: '직접 입력',
};
/** One image being made. */
export interface ImageJob {
  id: string;
  kind: 'person' | 'view' | 'place' | 'image';
  /** The candidate whose angle is made, or the image that gets a new pose; null for anything new. */
  target: string | null;
  view?: PersonView;
}
/** What one persona has on this PC that is not saved or used yet, and what all choose from. */
export interface ImageStudioView {
  personaId: string;
  /** The people and places are the same for every persona, and so are the jobs that make them. */
  people: PersonCandidate[];
  places: PlaceCandidate[];
  /** The images for posts, in the order shown. */
  images: PostImage[];
  jobs: ImageJob[];
  /** Images being made for the employee, every persona counted. */
  running: number;
  /** The same for every persona. */
  ways: ImageWays;
}

export interface PersonaInput {
  personaId: string;
}
/** Everything that makes an image says what makes it. */
export interface MakeInput extends PersonaInput {
  via: ImageVia;
}

export interface ImageResult {
  status: 'ok' | 'error';
  problem: Problem | null;
}
export interface PersonaImagesResult extends ImageResult {
  /** Null when the server could not be read: not the same as having no person. */
  personas: PersonaImages[] | null;
}
export interface ImageStudioResult extends ImageResult {
  studio: ImageStudioView | null;
}
export interface ImageItemsResult extends DailyResult {
  items?: ImageItems;
}

export interface PersonaImageMethods {
  /** The saved people and places of every persona of the employee, from the server. */
  getPersonaImages(): Promise<PersonaImagesResult>;
  getImageStudio(input: PersonaInput): Promise<ImageStudioResult>;
  /** The first photo of a new person, from the described items. */
  makePersonCandidate(input: MakeInput & { items: ImageItems }): Promise<ImageResult>;
  /** The angles a candidate does not have yet. */
  makePersonViews(input: MakeInput & { candidateId: string }): Promise<ImageResult>;
  /** One angle drawn again the same way, for one that came out wrong. */
  remakePersonView(
    input: MakeInput & { candidateId: string; view: PersonView },
  ): Promise<ImageResult>;
  /** Deletes a candidate with its angles from this PC; not while it is saved or its angles made. */
  deletePersonCandidate(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  /** Keeps a candidate's photos on the server as the persona's person; the others stay candidates. */
  savePerson(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  makePlaceCandidate(input: MakeInput & { items: ImageItems }): Promise<ImageResult>;
  /** Deletes a candidate from this PC; not while it is saved. */
  deletePlaceCandidate(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  /** Keeps a candidate on the server as a place of the persona; the others stay candidates. */
  savePlace(input: PersonaInput & { name: string; candidateId: string }): Promise<ImageResult>;
  renamePlace(input: PersonaInput & { placeId: string; name: string }): Promise<ImageResult>;
  deletePlace(input: PersonaInput & { placeId: string }): Promise<ImageResult>;
  /** One image of the saved person for a post. */
  makeImage(
    input: MakeInput & { items: ImageItems } & (
        | {
            shot: 'full';
            /** A saved place or a typed one. */
            place: { id: string } | { text: string };
            hide: FaceHide;
            /** How the face is hidden, with `own`; empty leaves it to AI. */
            hideText: string;
          }
        /** What she stands on; empty leaves it to AI. */
        | { shot: 'air'; ground: string }
      ),
  ): Promise<ImageResult>;
  /** The same image in another pose, as a new one (2026-12-08). */
  changeImagePose(input: MakeInput & { imageId: string }): Promise<ImageResult>;
  /** Deletes an image from this PC. */
  deleteImage(input: PersonaInput & { imageId: string }): Promise<ImageResult>;
  /** Makes a draft without text from the chosen images, in their order; the others stay. */
  createImageDraft(input: PersonaInput & { imageIds: string[] }): Promise<DailyResult>;
  onImageStudio(listener: (studio: ImageStudioView) => void): () => void;
  /** ChatGPT writes every item of a post's image for the persona. */
  writeImageItems(input: PersonaInput & { shot: ImageShot }): Promise<ImageItemsResult>;
}
