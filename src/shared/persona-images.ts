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

/** The items of a person read back from a description's `label: value` lines. */
export function describedItems(description: string): ImageItems {
  const lines = description.split('\n');
  return Object.fromEntries(
    IMAGE_FIELDS.person.flatMap(({ key, label }) => {
      const line = lines.find((item) => item.startsWith(`${label}:`));
      const value = line?.slice(label.length + 1).trim();
      return value ? [[key, value]] : [];
    }),
  );
}
/** The person of every persona is a woman (2026-12-07, the user's call). */
export const PERSON_GENDER = '여성';
/** The items of a person the persona already decides: the gender, and its own 나이 if it has one. */
export function personaItems(description: string): ImageItems {
  const { age } = describedItems(description);
  return { gender: PERSON_GENDER, ...(age ? { age } : {}) };
}

/**
 * How every photo of a persona is taken (2026-12-07): from above with the face out of the picture,
 * or from head to toe. Chosen with the person and saved with it; the names are the server's.
 */
export type PersonConcept = 'air' | 'full';
/** The saved person's photos; the role names are the server's. */
export type PersonRole = 'top' | 'front' | 'side' | 'back';
export type PersonView = 'side' | 'back';
/** The photos a person of each concept is saved with. */
export const PERSON_ROLES: Record<PersonConcept, PersonRole[]> = {
  air: ['top'],
  full: ['front', 'side', 'back'],
};
export const PERSON_ROLE_LABELS: Record<PersonRole, string> = {
  top: '항공샷',
  front: '정면',
  side: '측면',
  back: '후면',
};
/** The items of a form as a concept shows them: seen from above, a person has no face. */
export const imageFields = (kind: ImageFormKind, concept: PersonConcept) =>
  IMAGE_FIELDS[kind].filter((field) => concept === 'full' || field.key !== 'face');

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
/** The subscription is used up until a known time. The windows say so themselves. */
export const SUBSCRIPTION_LIMIT = 'image_subscription_limit';

export interface PersonaPlace {
  id: string;
  name: string;
  url: string;
}
/** What the server keeps for one persona. The photos are shown through `threads-daily:`. */
export interface PersonaImages {
  personaId: string;
  person: {
    concept: PersonConcept;
    /** Empty for a person made from an uploaded photo. */
    description: string;
    /** In the order of `PERSON_ROLES`. */
    photos: { role: PersonRole; url: string }[];
  } | null;
  places: PersonaPlace[];
}

/** The part of an uploaded photo used as a place, in that photo's pixels. */
export interface PhotoCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** A photo staff uploaded, turned upright and made small enough to send. */
export interface UploadedPhoto {
  id: string;
  url: string;
  width: number;
  height: number;
}
export interface PersonCandidate {
  id: string;
  concept: PersonConcept;
  url: string;
  /** Made for `full` only. */
  views: Record<PersonView, string | null>;
}
export interface PlaceCandidate {
  id: string;
  url: string;
  /** The '장소' item it was made with: the name a place starts from. */
  place: string;
  /** The same place with the person in it, only to look at; null until it is made. */
  preview: string | null;
}
/** The two lists of the image window, each with its own choices: made by AI, or from files. */
export type ImageShelf = 'ai' | 'photo';
export interface PostImage {
  id: string;
  url: string;
  /** Came from a file, so there is nothing to save. */
  loaded: boolean;
}
/** How a post's image hides the face; the names are the server's. */
export type FaceHide = 'none' | 'phone' | 'camera' | 'hat' | 'back' | 'own';
export const FACE_HIDES: Record<FaceHide, string> = {
  none: '가리지 않기',
  phone: '휴대폰',
  camera: '카메라',
  hat: '모자',
  back: '뒷모습',
  own: '직접 입력',
};
/** One image being made. */
export interface ImageJob {
  id: string;
  kind: 'person' | 'view' | 'place' | 'preview' | 'image';
  /**
   * The candidate whose angle or preview is made, or the image whose pose is changed; null for
   * anything new.
   */
  target: string | null;
  view?: PersonView;
  /** Of a new person. */
  concept?: PersonConcept;
  /** Where a post's image will go. */
  shelf?: ImageShelf;
}
/** The images one persona has on this PC that are not saved or used yet. */
export interface ImageStudioView {
  personaId: string;
  people: PersonCandidate[];
  personPhoto: UploadedPhoto | null;
  places: PlaceCandidate[];
  placePhoto: UploadedPhoto | null;
  /** The images for posts, in the order shown. */
  images: Record<ImageShelf, PostImage[]>;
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
export type PhotoUse = 'person' | 'place';
/** A candidate staff chose, or the cropped part of the uploaded photo. */
export type PlaceSource = { candidateId: string } | { crop: PhotoCrop };

export interface ImageResult {
  status: 'ok' | 'cancelled' | 'error';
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
  /** The first photo of a new person, from the described items or from the uploaded photo. */
  makePersonCandidate(
    input: MakeInput & { concept: PersonConcept } & ({ items: ImageItems } | { photo: true }),
  ): Promise<ImageResult>;
  /** The angles a `full` candidate does not have yet. */
  makePersonViews(input: MakeInput & { candidateId: string }): Promise<ImageResult>;
  /** One angle made again. With a request only that is changed; without one it starts afresh. */
  remakePersonView(
    input: MakeInput & { candidateId: string; view: PersonView; request: string },
  ): Promise<ImageResult>;
  /** Keeps a candidate's photos on the server and drops every candidate on this PC. */
  savePerson(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  makePlaceCandidate(input: MakeInput & { items: ImageItems }): Promise<ImageResult>;
  /** Puts the saved person into a place to look at. Made once for each place. */
  previewPlace(input: MakeInput & { candidateId: string }): Promise<ImageResult>;
  savePlace(input: PersonaInput & { name: string; source: PlaceSource }): Promise<ImageResult>;
  renamePlace(input: PersonaInput & { placeId: string; name: string }): Promise<ImageResult>;
  deletePlace(input: PersonaInput & { placeId: string }): Promise<ImageResult>;
  /** Opens the file picker for the one photo a person or a place is made from. */
  pickImagePhoto(input: PersonaInput & { use: PhotoUse }): Promise<ImageResult>;
  /** Takes a dropped photo; the preload reads its native path. */
  addImagePhoto(input: PersonaInput & { use: PhotoUse; file: File }): Promise<ImageResult>;
  /** The window it was uploaded in closed without a save. */
  removeImagePhoto(input: PersonaInput & { use: PhotoUse }): Promise<ImageResult>;
  /** One image of the saved person for a post, at a saved place or a typed one (`air`: a floor). */
  makeImage(
    input: MakeInput & {
      place: { id: string } | { text: string };
      hide: FaceHide;
      /** How the face is hidden, with `own`; empty leaves it to AI. */
      hideText: string;
      items: ImageItems;
    },
  ): Promise<ImageResult>;
  /** The same image in another pose, put right after it. */
  changeImagePose(input: MakeInput & { imageId: string; pose: string }): Promise<ImageResult>;
  /** Writes an image into the persona's folder in the work folder; `name` is the persona's. */
  saveImage(input: PersonaInput & { imageId: string; name: string }): Promise<ImageResult>;
  /** Opens the file picker in the persona's folder; the chosen images go to the `photo` shelf. */
  pickImages(input: PersonaInput & { name: string }): Promise<ImageResult>;
  addImages(input: PersonaInput & { files: File[] }): Promise<ImageResult>;
  /** Makes a draft without text from the chosen images, in their order, and empties the shelf. */
  createImageDraft(
    input: PersonaInput & { shelf: ImageShelf; imageIds: string[] },
  ): Promise<DailyResult>;
  onImageStudio(listener: (studio: ImageStudioView) => void): () => void;
  /** ChatGPT writes every item of a form for the persona. */
  writeImageItems(
    input: PersonaInput & { kind: ImageFormKind; concept: PersonConcept },
  ): Promise<ImageItemsResult>;
}
