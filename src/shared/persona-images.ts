import type { Problem } from './contracts';
import type { DailyResult } from './daily';

/** Main → renderer: one persona's studio after it changed (`ImageStudioView`). */
export const IMAGE_STUDIO_CHANGED = 'tmm:image-studio:changed';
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
/** What the description of an image says of its outfit when it came from an attached photo. */
export const OUTFIT_ATTACHED = '첨부한 이미지';
/** This PC's copy of the photo staff attached for the outfit (2026-12-08). */
export interface OutfitPhoto {
  id: string;
  url: string;
}
/** What one persona has on this PC that is not saved or used yet, and what all choose from. */
export interface ImageStudioView {
  personaId: string;
  /** The people and places are the same for every persona. */
  people: PersonCandidate[];
  places: PlaceCandidate[];
  /** The images for posts, in the order shown. */
  images: PostImage[];
}

export interface PersonaInput {
  personaId: string;
}

export interface ImageResult {
  status: 'ok' | 'error';
  problem: Problem | null;
  /** Shown as an error toast even though the action succeeded, e.g. post-processing failed. */
  warning?: string;
}
export interface PersonaImagesResult extends ImageResult {
  /** Null when the server could not be read: not the same as having no person. */
  personas: PersonaImages[] | null;
}
export interface ImageStudioResult extends ImageResult {
  studio: ImageStudioView | null;
}
export interface OutfitResult extends ImageResult {
  /** Null when no file was chosen: what was attached stays. */
  outfit: OutfitPhoto | null;
}
export interface ImageDownloadResult extends ImageResult {
  /** The name it was saved under; null when no place was chosen. */
  fileName: string | null;
}

export interface PersonaImageMethods {
  /** The saved people and places of every persona of the employee, from the server. */
  getPersonaImages(): Promise<PersonaImagesResult>;
  /** `outfitId` is the attached photo the window has now; a copy it no longer has is deleted. */
  getImageStudio(input: PersonaInput & { outfitId?: string | null }): Promise<ImageStudioResult>;
  /** The first photo of a new person, from the described items. */
  makePersonCandidate(input: PersonaInput & { items: ImageItems }): Promise<ImageResult>;
  /** The angles a candidate does not have yet. */
  makePersonViews(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  /** One angle drawn again the same way, for one that came out wrong. */
  remakePersonView(
    input: PersonaInput & { candidateId: string; view: PersonView },
  ): Promise<ImageResult>;
  /** Deletes a candidate with its angles from this PC; not while it is saved. */
  deletePersonCandidate(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  /** Keeps a candidate's photos on the server as the persona's person; the others stay candidates. */
  savePerson(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  makePlaceCandidate(input: PersonaInput & { items: ImageItems }): Promise<ImageResult>;
  /** Deletes a candidate from this PC; not while it is saved. */
  deletePlaceCandidate(input: PersonaInput & { candidateId: string }): Promise<ImageResult>;
  /** Keeps a candidate on the server as a place of the persona; the others stay candidates. */
  savePlace(input: PersonaInput & { name: string; candidateId: string }): Promise<ImageResult>;
  renamePlace(input: PersonaInput & { placeId: string; name: string }): Promise<ImageResult>;
  deletePlace(input: PersonaInput & { placeId: string }): Promise<ImageResult>;
  /** Asks for a photo of an outfit and copies it, in place of the one before. */
  pickOutfit(input: PersonaInput): Promise<OutfitResult>;
  /** One image of the saved person for a post. With an attached photo, `extra` is what staff typed below it. */
  makeImage(
    input: PersonaInput & { items: ImageItems; outfitId?: string } & (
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
  changeImagePose(input: PersonaInput & { imageId: string }): Promise<ImageResult>;
  /** Asks where to and saves a copy of an image there; the image stays (2026-12-08). */
  downloadImage(input: PersonaInput & { imageId: string }): Promise<ImageDownloadResult>;
  /** Deletes an image from this PC. */
  deleteImage(input: PersonaInput & { imageId: string }): Promise<ImageResult>;
  /** Makes a draft without text from the chosen images, in their order; the others stay. */
  createImageDraft(input: PersonaInput & { imageIds: string[] }): Promise<DailyResult>;
  onImageStudio(listener: (studio: ImageStudioView) => void): () => void;
}
