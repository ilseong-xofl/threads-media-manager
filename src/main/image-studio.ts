import { createHash, randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DAILY_MEDIA_SCHEME } from '../shared/contracts';
import {
  DESCRIBED_FIELDS,
  describedItems,
  FACE_HIDES,
  IMAGE_FIELDS,
  IMAGE_SHOTS,
  IMAGE_TEXT_LIMIT,
  OUTFIT_ATTACHED,
  PERSON_GENDER,
  PERSON_ROLES,
  PLACE_NAME_LIMIT,
  type FaceHide,
  type ImageField,
  type ImageFormKind,
  type ImageItems,
  type ImageDownloadResult,
  type ImageResult,
  type ImageStudioResult,
  type ImageStudioView,
  type OutfitPhoto,
  type OutfitResult,
  type PersonaImages,
  type PersonaImagesResult,
  type PersonView,
} from '../shared/persona-images';
import type { AiWorkName } from '../shared/ai-work';
import type { AiJob, AiWork } from './ai-work';
import type { CodexExecution } from './codex-connection';
import { ViewError } from './collection';
import { DailyMediaLibrary } from './daily-media';
import type { DailyScope } from './daily-store';
import { exactKeys, isObject } from './managed-threads-store';
import { uuid } from './mobile-publication-data';
import {
  parseUploadUrls,
  preparedFileDigest,
  signedS3Url,
  uploadPublicationFile,
} from './publication-s3-upload';
import {
  ServiceApiError,
  type ImageOperation,
  type ServiceApiClient,
  type ServiceBusinessContext,
} from './service-api';
import type { MadeImage, SubscriptionImages, SubscriptionPlan } from './subscription-image';

type Client = Pick<
  ServiceApiClient,
  | 'getBusinessContext'
  | 'assertBusinessContext'
  | 'businessSignal'
  | 'personaImageRequest'
  | 'makeImage'
>;
export interface ImageStudioOptions {
  client: Client;
  userData: string;
  service: string;
  /** Makes the images, one work at a time. */
  work: Pick<AiWork, 'start' | 'cancel'>;
  /** The employee's own ChatGPT. */
  subscription: Pick<SubscriptionImages, 'make'>;
  /** Writes a photo as the JPEG the server takes (`launchPhotoToJpeg`). */
  toJpeg(source: string, destination: string): Promise<void>;
  /** Crops 1px from each edge of a generated post image into a clean JPEG (`launchCropGeneratedImage`). */
  cropImage(source: string, destination: string): Promise<void>;
  /** Asks staff for one photo; null when none was chosen. */
  pickPhoto(): Promise<string | null>;
  /** Asks staff where to save a file of this name; null when no place was chosen. */
  saveAs(fileName: string): Promise<string | null>;
  /** Moves a file to the computer's trash (`shell.trashItem`). */
  trash(path: string): Promise<void>;
  /** The name a post's image gets in the trash or as a download. */
  personaName(scope: DailyScope, personaId: string): Promise<string | undefined>;
  now?: () => Date;
  /** A persona's studio changed; only called for the employee who is signed in. */
  onChange(view: ImageStudioView): void;
  upload?: typeof uploadPublicationFile;
  /** Reads a saved photo from its signed address. */
  fetch?: typeof fetch;
}

interface StoredImage {
  id: string;
  ext: string;
  /** How it was taken and the items it was made with; nothing changes it later (2026-12-08). */
  description: string;
  /** Its copy in the last draft made of it: the image is in use while a post has that attachment. */
  mediaId?: string;
}
/**
 * What `studio.json` keeps: `people` and `places` each in a folder the employee's personas share,
 * everything else in the folder of one persona. Every image is `<id>.jpg` beside it (one for a post
 * keeps its own type), its id 32 hex characters of a UUID, so the id the server gets for a file or
 * a place is the same on every try.
 */
interface StoredStudio {
  /** Kept until staff delete them (2026-12-07). */
  people: {
    id: string;
    /** The items it was made with, as the server keeps them. */
    description: string;
    /** The other angles. */
    side?: string;
    face?: string;
    /** The persona whose person it is now: no candidate until that persona takes another. */
    usedBy?: string;
  }[];
  /** Kept until staff save or delete them (2026-12-07). */
  places: {
    id: string;
    /** The items it was made with; empty when none was filled. */
    description: string;
  }[];
  /** The images for posts, kept until a post with them is sent or staff delete them (2026-12-08). */
  images: StoredImage[];
  /** The copy of the photo attached for the outfit, until the window no longer has it (2026-12-08). */
  outfit?: string;
}
const emptyStudio = (): StoredStudio => ({
  people: [],
  places: [],
  images: [],
});

/** The folders of the people and of the places, beside those of the personas. */
const PEOPLE = 'people';
const PLACES = 'places';

/** One persona's folder of one employee, or a shared one. */
interface Space {
  partition: string;
  /** The persona the work is for, also in a shared folder. */
  personaId: string;
  directory: string;
}
/** The ids of this PC's photos that go with a request, by the name of their field. */
type JobPhotos = Partial<Record<'front' | 'photo' | 'outfit', string>>;
interface SavedPhoto {
  url: string;
  data?: Promise<Buffer>;
}

const newId = () => randomUUID().replaceAll('-', '');
/** The UUID an image's id was made from. */
const uuidOf = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const photoUrl = (id: string) => `${DAILY_MEDIA_SCHEME}://file/${id}`;

function fail(code: string, message: string): never {
  throw new ViewError(code, message);
}
const invalid = (): never => fail('image_input', '입력한 내용을 확인해 주세요.');
const gone = (): never => fail('image_gone', '사진을 찾을 수 없습니다. 창을 닫고 열어 주세요.');
const unreadable = (): never =>
  fail('INVALID_RESPONSE', '인물·장소 정보를 확인하지 못했습니다. 잠시 후 시도해 주세요.');
const POST_PROCESS_WARNING = '이미지 후처리에 실패했습니다. 개발팀에 문의해 주세요.';

/** One typed line as it is sent; empty when nothing was typed. */
function line(value: unknown, limit = IMAGE_TEXT_LIMIT): string {
  if (typeof value !== 'string') return invalid();
  const text = value.trim();
  return [...text].length > limit || /[\p{Cc}\p{Cs}]/u.test(text) ? invalid() : text;
}
/** The filled items of a form; the server decides the ones left out. */
function imageItems(fields: ImageField[], value: unknown): ImageItems {
  if (!isObject(value)) return invalid();
  const known = fields.map((field) => field.key);
  if (Object.keys(value).some((key) => !known.includes(key))) return invalid();
  return Object.fromEntries(
    known.flatMap((key) => {
      const text = value[key] === undefined ? '' : line(value[key]);
      return text ? [[key, text]] : [];
    }),
  );
}
/** The filled items as `label: value` lines, which `describedItems` reads back. */
const describe = (kind: ImageFormKind, items: ImageItems) =>
  DESCRIBED_FIELDS[kind]
    .filter((field) => items[field.key])
    .map((field) => `${field.label}: ${items[field.key]}`)
    .join('\n');
/** Checks an input's exact keys and its persona. */
function input(value: unknown, keys: string[]): Record<string, unknown> & { personaId: string } {
  if (!isObject(value) || !exactKeys(value, ['personaId', ...keys]) || !uuid(value.personaId))
    return invalid();
  return value as Record<string, unknown> & { personaId: string };
}
interface FullScene {
  place: { id: string } | { text: string };
  hide: FaceHide;
  hideText?: string;
}
type Scene = ({ shot: 'full' } & FullScene) | { shot: 'air'; ground: string };
/** Where a photo from head to toe is taken and how the face is hidden, as the server takes them. */
function fullScene({ place, hide, hideText: typed }: Record<string, unknown>): FullScene {
  if (!isObject(place) || typeof hide !== 'string' || !Object.hasOwn(FACE_HIDES, hide))
    return invalid();
  const spot = exactKeys(place, ['id'])
    ? uuid(place.id)
      ? { id: place.id }
      : invalid()
    : exactKeys(place, ['text'])
      ? { text: line(place.text) }
      : invalid();
  const hideText = line(typed);
  return {
    place: spot,
    hide: hide as FaceHide,
    ...(hide === 'own' && hideText ? { hideText } : {}),
  };
}

/** The server's words for one image and the photos that go with it, in the order it counts them. */
function imagePlan(
  raw: unknown,
): SubscriptionPlan & { images: ({ field: keyof JobPhotos } | { url: string })[] } {
  if (
    !isObject(raw) ||
    typeof raw.prompt !== 'string' ||
    !raw.prompt.trim() ||
    !Number.isSafeInteger(raw.width) ||
    !Number.isSafeInteger(raw.height) ||
    !Array.isArray(raw.images)
  )
    return unreadable();
  return {
    prompt: raw.prompt,
    width: raw.width as number,
    height: raw.height as number,
    images: raw.images.map((image: unknown) => {
      if (!isObject(image)) return unreadable();
      const { field, url } = image;
      if (field === 'front' || field === 'photo' || field === 'outfit') return { field };
      return typeof url === 'string' && signedS3Url(url) ? { url } : unreadable();
    }),
  };
}

/** A file name without its type that Windows and macOS take, for staff to find it by. */
export function imageFileName(persona: string, at: Date): string {
  let name = '';
  for (const char of persona.trim().replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]/gu, '_')) {
    if (name.length + char.length > 40) break;
    name += char;
  }
  name = name.replace(/^[.\s]+|[.\s]+$/g, '') || '이미지';
  // Windows keeps these for devices, whatever follows a dot.
  if (/^(con|prn|aux|nul|(com|lpt)[\d¹²³])\s*(\.|$)/i.test(name)) name = `_${name}`;
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  return `${name}_${day}_${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
}

const safeProblem = (error: unknown) =>
  error instanceof ViewError || error instanceof ServiceApiError
    ? { code: error.code, message: error.message }
    : {
        code: 'image_failed',
        message: '이미지 작업을 끝내지 못했습니다. 저장 공간을 확인하고 시도해 주세요.',
      };

/**
 * The people, places and images of personas (2026-12-07). What is being chosen stays on this PC,
 * under `image-studio/<employee>/<persona>/`, and the people and places every persona chooses from
 * under `people/` and `places/` beside it; what was saved is the server's, and its photos are held
 * in memory only. `AiWork` decides whether the employee's ChatGPT or the server makes an image.
 */
export class ImageStudio {
  /** The persona an image is being made for. */
  private making: string | null = null;
  /** Jobs and saves under way. */
  private readonly pending = new Set<Promise<unknown>>();
  /** The people and places being saved for a persona. */
  private readonly savingCandidates = new Set<{ id: unknown }>();
  /** Stops a save when the app closes. */
  private closing = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  /** The signed-in employee's partition; nothing of another one is served or announced. */
  private current: string | null = null;
  /** The names files went to the trash under, so that no two are the same. */
  private readonly trashNames = new Set<string>();
  /** The images of the studios shown so far, by id. */
  private readonly files = new Map<string, string>();
  /** The saved photos the server last listed, by an id that stays the same for the same photo. */
  private photos = new Map<string, SavedPhoto>();
  /** The people and places the server last listed. */
  private saved: PersonaImages[] = [];
  private listing: Promise<PersonaImages[]> | null = null;

  constructor(private readonly options: ImageStudioOptions) {}

  /** An image is being made or a person or place is being saved. */
  get active(): boolean {
    return this.pending.size > 0;
  }
  busy(personaId: string): boolean {
    return this.making === personaId;
  }
  private now(): Date {
    return (this.options.now ?? (() => new Date()))();
  }
  /**
   * The files of chosen images in the order given, with the names their attachments show. One whose
   * copy is among the `attached` of the posts is in use and refused.
   */
  async chosen(scope: DailyScope, personaId: string, ids: string[], attached: ReadonlySet<string>) {
    const space = this.space(scope.ownerId, personaId);
    const { images } = await this.read(space);
    return ids.map((id, index) => {
      const { ext, mediaId } = images.find((image) => image.id === id) ?? gone();
      if (mediaId && attached.has(mediaId))
        fail('image_used', '다른 글에 사용 중인 이미지입니다. 다른 이미지를 골라 주세요.');
      return { path: this.file(space, id, ext), name: `이미지 ${index + 1}.${ext}` };
    });
  }
  /** Notes the attachments a draft gets as copies of images, by the id of the image. */
  async attach(
    scope: DailyScope,
    personaId: string,
    copies: ReadonlyMap<string, string>,
  ): Promise<void> {
    const space = this.space(scope.ownerId, personaId);
    await this.update(space, ({ images }) => {
      for (const image of images) image.mediaId = copies.get(image.id) ?? image.mediaId;
    });
    this.announce(space);
  }
  /** Moves the images behind the attachments of a sent post to the trash (2026-12-08). */
  async trashSent(scope: DailyScope, personaId: string, mediaIds: string[]): Promise<void> {
    await this.trashImages(scope.ownerId, personaId, ({ mediaId }) =>
      mediaIds.some((id) => id === mediaId),
    );
  }
  /** Who is signed in. Anyone else's photos leave the memory. */
  owner(ownerId: string | null): void {
    const next =
      ownerId === null
        ? null
        : DailyMediaLibrary.partition({ service: this.options.service, ownerId });
    if (next === this.current) return;
    this.current = next;
    this.files.clear();
    this.photos.clear();
    this.saved = [];
    this.listing = null;
  }
  /** Stops the images being made; what is already on this PC stays. */
  async cancelAndWait(): Promise<void> {
    this.closing.abort();
    if (this.making) this.options.work.cancel();
    await Promise.allSettled([...this.pending]);
    this.closing = new AbortController();
  }
  /** Deletes what a removed persona had here; its person is a candidate again. */
  async remove(scope: DailyScope, personaId: string): Promise<void> {
    const { directory } = this.space(scope.ownerId, personaId);
    await this.serial(() => rm(directory, { recursive: true, force: true }));
    await this.use(this.space(scope.ownerId, personaId, PEOPLE), null);
  }

  /** The image behind a `threads-daily://file/<id>` address, or null when it is not one of these. */
  async respond(request: Request): Promise<Response | null> {
    const id = /^threads-daily:\/\/file\/([a-f0-9]{32})$/.exec(request.url)?.[1];
    if (!id || request.method !== 'GET') return null;
    const path = this.files.get(id);
    if (!path && !this.photos.has(id)) return null;
    try {
      const data = path ? await readFile(path) : await this.savedPhoto(id);
      return new Response(new Uint8Array(data), {
        headers: {
          'Content-Type': path?.endsWith('.png') ? 'image/png' : 'image/jpeg',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  async list(): Promise<PersonaImagesResult> {
    let personas: PersonaImages[] | null = null;
    const result = await this.run(async () => {
      personas = await this.readSaved();
    });
    return { ...result, personas };
  }
  async studio(value: unknown): Promise<ImageStudioResult> {
    let studio: ImageStudioView | null = null;
    const result = await this.run(async (context) => {
      const holds = isObject(value) && value.outfitId !== undefined;
      const { personaId, outfitId } = input(value, holds ? ['outfitId'] : []);
      const space = this.space(context.ownerId, personaId);
      const { outfit } = await this.read(space);
      if (holds && outfit && outfit !== outfitId)
        await this.update(space, (stored) => {
          delete stored.outfit;
        });
      studio = this.view(space, await this.shown(space));
    });
    return { ...result, studio };
  }

  makePersonCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, items: typed } = input(value, ['items']);
      const items: ImageItems = {
        ...imageItems(IMAGE_FIELDS.person, typed),
        gender: PERSON_GENDER,
      };
      const space = this.space(context.ownerId, personaId, PEOPLE);
      await this.job(space, '이미지 생성', async (job) => {
        const { id } = await this.make(context, space, job, 'person-candidates', { items });
        await this.update(space, (studio) => {
          studio.people.push({ id, description: describe('person', items) });
        });
      });
    });
  }
  makePersonViews(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId } = input(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId, PEOPLE);
      await this.job(space, '이미지 생성', async (job) => {
        const person = await this.person(space, candidateId);
        const missing = (['side', 'face'] as const).filter((view) => !person[view]);
        for (const [index, view] of missing.entries()) {
          const part = missing.length > 1 ? `${index + 1}/${missing.length}` : undefined;
          await this.makeView(context, space, job, candidateId, view, part);
        }
      });
    });
  }
  remakePersonView(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId, view } = input(value, ['candidateId', 'view']);
      if (view !== 'side' && view !== 'face') return invalid();
      const space = this.space(context.ownerId, personaId, PEOPLE);
      await this.job(space, '이미지 생성', (job) =>
        this.makeView(context, space, job, candidateId, view),
      );
    });
  }
  /** Takes a candidate off the list as the persona's person, and puts the one before it back. */
  private use(space: Space, id: string | null): Promise<void> {
    return this.update(space, ({ people }) => {
      for (const person of people)
        if (person.id === id) person.usedBy = space.personaId;
        else if (person.usedBy === space.personaId) delete person.usedBy;
    });
  }
  private async makeView(
    context: ServiceBusinessContext,
    space: Space,
    job: AiJob,
    candidateId: unknown,
    view: PersonView,
    part?: string,
  ) {
    const { id: front } = await this.person(space, candidateId);
    const { id } = await this.make(context, space, job, 'person-views', { view }, { front }, part);
    await this.update(
      space,
      (studio) => {
        const kept = studio.people.find((item) => item.id === candidateId);
        if (kept) kept[view] = id;
      },
      id,
    );
    this.announce(space);
  }
  deletePersonCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId } = input(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId, PEOPLE);
      await this.update(space, (studio) => {
        this.assertNotSaving(candidateId);
        studio.people = studio.people.filter((person) => person.id !== candidateId);
      });
      this.announce(space);
    });
  }
  private assertNotSaving(id: unknown): void {
    if ([...this.savingCandidates].some((candidate) => candidate.id === id))
      fail('image_busy', '이 후보를 저장하고 있어 삭제할 수 없습니다.');
  }
  /** Runs the save of a candidate, which cannot be deleted meanwhile. */
  private async saving(id: unknown, save: () => Promise<void>): Promise<void> {
    const candidate = { id };
    this.savingCandidates.add(candidate);
    try {
      await save();
    } finally {
      this.savingCandidates.delete(candidate);
    }
  }
  savePerson(value: unknown): Promise<ImageResult> {
    return this.run((context) =>
      this.track(async () => {
        const { personaId, candidateId } = input(value, ['candidateId']);
        const space = this.space(context.ownerId, personaId, PEOPLE);
        await this.saving(candidateId, async () => {
          const { id, description, side, face } = await this.person(space, candidateId);
          if (!side || !face) return fail('image_views', '다른 각도를 먼저 만들어 주세요.');
          // In the order of `PERSON_ROLES`.
          const uploaded = await this.uploadAll(context, space, [id, side, face]);
          await this.options.client.personaImageRequest(context, 'person', personaId, {
            description,
            images: uploaded.map((file, index) => ({ role: PERSON_ROLES[index], ...file })),
          });
          await this.use(space, id);
        });
        this.announce(space);
      }),
    );
  }

  makePlaceCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, items: typed } = input(value, ['items']);
      const items = imageItems(IMAGE_FIELDS.place, typed);
      const space = this.space(context.ownerId, personaId, PLACES);
      await this.job(space, '이미지 생성', async (job) => {
        const { id } = await this.make(context, space, job, 'place-candidates', { items });
        await this.update(space, (studio) => {
          studio.places.push({ id, description: describe('place', items) });
        });
      });
    });
  }
  deletePlaceCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId } = input(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId, PLACES);
      await this.update(space, (studio) => {
        this.assertNotSaving(candidateId);
        studio.places = studio.places.filter((place) => place.id !== candidateId);
      });
      this.announce(space);
    });
  }
  /** Keeps a candidate's photo on the server as a place of the persona; the others stay. */
  savePlace(value: unknown): Promise<ImageResult> {
    return this.run((context) =>
      this.track(async () => {
        const { personaId, name: typed, candidateId } = input(value, ['name', 'candidateId']);
        const name = line(typed, PLACE_NAME_LIMIT);
        if (!name) return invalid();
        const space = this.space(context.ownerId, personaId, PLACES);
        await this.saving(candidateId, async () => {
          const { id } = await this.place(space, candidateId);
          const [image] = await this.uploadAll(context, space, [id]);
          await this.options.client.personaImageRequest(
            context,
            'place',
            personaId,
            { name, image },
            uuidOf(id),
          );
          await this.update(space, (studio) => {
            studio.places = studio.places.filter((place) => place.id !== id);
          });
        });
        this.announce(space);
      }),
    );
  }
  renamePlace(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, placeId, name: typed } = input(value, ['placeId', 'name']);
      const name = line(typed, PLACE_NAME_LIMIT);
      if (!name || !uuid(placeId)) return invalid();
      await this.options.client.personaImageRequest(context, 'place', personaId, { name }, placeId);
    });
  }
  deletePlace(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, placeId } = input(value, ['placeId']);
      if (!uuid(placeId)) return invalid();
      await this.options.client.personaImageRequest(
        context,
        'delete-place',
        personaId,
        undefined,
        placeId,
      );
    });
  }

  async pickOutfit(value: unknown): Promise<OutfitResult> {
    let outfit: OutfitPhoto | null = null;
    const result = await this.run(async (context) => {
      const space = this.space(context.ownerId, input(value, []).personaId);
      const source = await this.options.pickPhoto();
      if (!source) return;
      await this.track(async () => {
        const id = newId();
        await mkdir(space.directory, { recursive: true, mode: 0o700 });
        await this.options.toJpeg(source, this.file(space, id));
        await this.update(space, (studio) => {
          studio.outfit = id;
        });
        this.files.set(id, this.file(space, id));
        outfit = { id, url: photoUrl(id) };
      });
    });
    return { ...result, outfit };
  }
  makeImage(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const air = isObject(value) && value.shot === 'air';
      const worn = isObject(value) && value.outfitId !== undefined;
      const fields = input(value, [
        'shot',
        ...(air ? ['ground'] : ['place', 'hide', 'hideText']),
        'items',
        ...(worn ? ['outfitId'] : []),
      ]);
      if (!air && fields.shot !== 'full') return invalid();
      const scene: Scene = air
        ? { shot: 'air', ground: line(fields.ground) }
        : { shot: 'full', ...fullScene(fields) };
      const items = imageItems(IMAGE_FIELDS.image, fields.items);
      const taken = this.sceneItems(fields.personaId, scene);
      const description = describe('image', {
        ...taken,
        ...items,
        ...(worn ? { outfit: OUTFIT_ATTACHED } : {}),
      });
      const space = this.space(context.ownerId, fields.personaId);
      return this.job(space, '이미지 생성', async (job) => {
        const { outfit } = await this.read(space);
        if (worn && (!outfit || outfit !== fields.outfitId)) return gone();
        const photos = worn ? { outfit } : {};
        const { id, ext, warning } = await this.make(
          context,
          space,
          job,
          'images',
          { ...scene, items },
          photos,
        );
        await this.update(space, (studio) => {
          studio.images.push({ id, ext, description });
        });
        return warning;
      });
    });
  }
  /** How an image is taken, in the words of the screen; a saved place by the name it has now. */
  private sceneItems(personaId: string, scene: Scene): ImageItems {
    const shot = IMAGE_SHOTS[scene.shot];
    if (scene.shot === 'air') return { shot, ground: scene.ground };
    const { place, hide, hideText } = scene;
    const places = this.saved.find((item) => item.personaId === personaId)?.places;
    return {
      shot,
      place: 'id' in place ? (places?.find(({ id }) => id === place.id)?.name ?? '') : place.text,
      hide: FACE_HIDES[hide] + (hideText ? ` (${hideText})` : ''),
    };
  }
  changePose(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, imageId } = input(value, ['imageId']);
      if (typeof imageId !== 'string') return invalid();
      const space = this.space(context.ownerId, personaId);
      return this.job(space, '포즈 변경', async (job) => {
        // A copy, so that the image can go to the trash meanwhile. Its readers go by the content,
        // not by the name.
        const photo = newId();
        try {
          const { description } = await this.serial(async () => {
            const { images } = await this.stored(space);
            const image = images.find(({ id }) => id === imageId) ?? gone();
            await copyFile(this.file(space, image.id, image.ext), this.file(space, photo));
            return image;
          });
          const { id, ext, warning } = await this.make(
            context,
            space,
            job,
            'images',
            {},
            { photo },
          );
          const items = { ...describedItems('image', description), pose: '' };
          await this.update(space, (studio) => {
            studio.images.push({ id, ext, description: describe('image', items) });
          });
          return warning;
        } finally {
          const options = { recursive: true, force: true, maxRetries: 5 };
          await rm(this.file(space, photo), options).catch(() => {});
        }
      });
    });
  }
  async downloadImage(value: unknown): Promise<ImageDownloadResult> {
    let fileName: string | null = null;
    const result = await this.run(async (context) => {
      const { personaId, imageId } = input(value, ['imageId']);
      const { personaName, saveAs, service } = this.options;
      const { ownerId } = context;
      const space = this.space(ownerId, personaId);
      const { id, ext } =
        (await this.read(space)).images.find((image) => image.id === imageId) ?? gone();
      const persona = await personaName({ service, ownerId }, personaId).catch(() => undefined);
      const target = await saveAs(`${imageFileName(persona ?? '', this.now())}.${ext}`);
      if (!target) return;
      await this.track(() => copyFile(this.file(space, id, ext), target)).catch(() =>
        fail(
          'image_download',
          '이미지를 저장하지 못했습니다. 저장 위치와 여유 공간을 확인해 주세요.',
        ),
      );
      fileName = basename(target);
    });
    return { ...result, fileName };
  }
  deleteImage(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, imageId } = input(value, ['imageId']);
      await this.trashImages(context.ownerId, personaId, ({ id }) => id === imageId);
    });
  }
  /** Takes images off the list once they are in the trash; one that could not go there stays. */
  private async trashImages(
    ownerId: string,
    personaId: string,
    chosen: (image: StoredImage) => boolean,
  ): Promise<void> {
    const { personaName, service } = this.options;
    const space = this.space(ownerId, personaId);
    let failed = false;
    if ((await this.read(space)).images.some(chosen)) {
      const persona = await personaName({ service, ownerId }, personaId).catch(() => undefined);
      await this.update(space, async (studio) => {
        const kept: StoredImage[] = [];
        for (const image of studio.images) {
          if (chosen(image)) {
            if (await this.toTrash(space, image, persona ?? '')) continue;
            failed = true;
          }
          kept.push(image);
        }
        studio.images = kept;
      });
    }
    this.announce(space);
    if (failed)
      fail('image_trash', '이미지를 휴지통으로 옮기지 못했습니다. 잠시 후 시도해 주세요.');
  }
  /** Whether the file is gone from the folder; one that could not go has its own name again. */
  private async toTrash(space: Space, { id, ext }: StoredImage, persona: string) {
    const path = this.file(space, id, ext);
    const base = imageFileName(persona, this.now());
    let name = base;
    for (let count = 2; this.trashNames.has(name); count += 1) name = `${base}_${count}`;
    this.trashNames.add(name);
    const named = this.file(space, name, ext);
    try {
      await rename(path, named);
    } catch {
      return access(path).then(
        () => false,
        (error: NodeJS.ErrnoException) => error.code === 'ENOENT',
      );
    }
    try {
      await this.options.trash(named);
      return true;
    } catch {
      // What kept it from the trash, such as a virus scanner, may hold it for a moment longer.
      for (const wait of [0, 100, 300, 600]) {
        await delay(wait);
        if (
          await rename(named, path).then(
            () => true,
            () => false,
          )
        )
          break;
      }
      return false;
    }
  }

  // The work shared by the actions above.

  private async run(
    action: (context: ServiceBusinessContext) => Promise<string | void>,
  ): Promise<ImageResult> {
    try {
      const context = await this.options.client.getBusinessContext();
      this.owner(context.ownerId);
      const warning = await action(context);
      return { status: 'ok', problem: null, ...(warning ? { warning } : {}) };
    } catch (error) {
      return { status: 'error', problem: safeProblem(error) };
    }
  }
  /** The same employee's login as it is now; a connection check may have replaced it meanwhile. */
  private async renewed(context: ServiceBusinessContext): Promise<ServiceBusinessContext> {
    const now = await this.options.client.getBusinessContext();
    return now.ownerId === context.ownerId
      ? now
      : Promise.reject(
          new ServiceApiError('로그인이 변경되었습니다. 다시 확인해 주세요.', 'AUTH_CHANGED', 401),
        );
  }
  private track<T>(work: () => Promise<T>): Promise<T> {
    const running = work().finally(() => this.pending.delete(running));
    this.pending.add(running);
    return running;
  }
  /** Runs `work` as the one AI work. */
  private job<T = void>(
    space: Space,
    name: AiWorkName,
    work: (job: AiJob) => Promise<T>,
  ): Promise<T> {
    return this.track(() =>
      this.options.work.start('image', name, async (job) => {
        this.making = space.personaId;
        try {
          return await work(job);
        } finally {
          this.making = null;
          this.announce(space);
        }
      }),
    );
  }
  /**
   * Makes one image and writes it into the folder of the employee who asked for it, also when the
   * connection check failed or someone else signed in meanwhile. An image for a post is cropped by
   * 1px on each edge and kept as a clean high-quality JPEG without the uncropped original; if the
   * crop fails, the original is kept and shown with a warning. A photo to be saved on the server is
   * kept as JPEG.
   */
  private async make(
    context: ServiceBusinessContext,
    space: Space,
    job: AiJob,
    operation: ImageOperation,
    body: Record<string, unknown>,
    photos: JobPhotos = {},
    part?: string,
  ): Promise<{ id: string; ext: string; warning?: string }> {
    const image = await job.make<MadeImage>(
      {
        // A try may come long after the last one, so each asks for the login again.
        subscription: async (execution) =>
          this.subscribed(
            await this.renewed(context),
            space,
            execution,
            job.signal,
            operation,
            body,
            photos,
          ),
        api: async () => {
          const sent = { ...body };
          for (const [field, id] of Object.entries(photos))
            sent[field] = await this.encoded(space, id);
          const bytes = await this.options.client.makeImage(
            await this.renewed(context),
            operation,
            space.personaId,
            sent,
            job.signal,
          );
          return { bytes, ext: 'jpg' };
        },
      },
      part,
    );
    const made = { id: newId(), ext: image.ext };
    const path = this.file(space, made.id, made.ext);
    await mkdir(space.directory, { recursive: true, mode: 0o700 });
    await writeFile(path, image.bytes, { flag: 'wx', mode: 0o600 });
    if (operation === 'images') {
      const kept = { id: newId(), ext: 'jpg' };
      const cropped = this.file(space, kept.id, kept.ext);
      try {
        await this.options.cropImage(path, cropped);
      } catch {
        await rm(cropped, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
        return { ...made, warning: POST_PROCESS_WARNING };
      }
      // A virus scanner may hold the file for a moment; the cropped image is kept all the same.
      await rm(path, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      return kept;
    }
    if (made.ext === 'jpg') return made;
    const kept = { id: newId(), ext: 'jpg' };
    try {
      await this.options.toJpeg(path, this.file(space, kept.id));
    } finally {
      // A virus scanner may hold the file for a moment; the image is kept all the same.
      await rm(path, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    }
    return kept;
  }
  /** Has the employee's ChatGPT make one image as the server words it. */
  private async subscribed(
    context: ServiceBusinessContext,
    space: Space,
    execution: CodexExecution,
    signal: AbortSignal,
    operation: ImageOperation,
    body: Record<string, unknown>,
    photos: JobPhotos,
  ): Promise<MadeImage> {
    const planned = Object.fromEntries(Object.keys(photos).map((field) => [field, true]));
    const plan = imagePlan(
      await this.options.client.personaImageRequest(
        context,
        'plan',
        space.personaId,
        { operation, input: { ...body, ...planned } },
        undefined,
        signal,
      ),
    );
    const sources = plan.images.map((source) => {
      if ('url' in source) return () => this.download(source.url, signal);
      const id = photos[source.field] ?? unreadable();
      return () => readFile(this.file(space, id));
    });
    const files = await Promise.all(sources.map((read) => read())).catch(() =>
      fail('image_photos', '보낼 사진을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'),
    );
    return this.options.subscription.make(execution, plan, files, signal);
  }
  private async person(space: Space, id: unknown) {
    return (await this.read(space)).people.find((item) => item.id === id) ?? gone();
  }
  private async place(space: Space, id: unknown) {
    return (await this.read(space)).places.find((item) => item.id === id) ?? gone();
  }
  /** Puts photos into the server's staging area; the save that follows makes them permanent. */
  private async uploadAll(context: ServiceBusinessContext, space: Space, ids: string[]) {
    const { client, upload = uploadPublicationFile } = this.options;
    const files = await Promise.all(
      ids.map(async (id) => ({
        id: uuidOf(id),
        ...(await preparedFileDigest(this.file(space, id))),
      })),
    );
    const raw = await client.personaImageRequest(context, 'uploads', space.personaId, { files });
    const media = files.map((file, ordinal) => ({
      ...file,
      ordinal,
      kind: 'image' as const,
      contentType: 'image/jpeg' as const,
    }));
    try {
      const uploads = isObject(raw) && Array.isArray(raw.uploads) ? raw.uploads : [];
      const signed = parseUploadUrls(
        { uploads: uploads.map((item) => isObject(item) && { ...item, mediaId: item.id }) },
        media,
      );
      const signal = AbortSignal.any([client.businessSignal(context), this.closing.signal]);
      for (const [index, item] of media.entries())
        await upload(
          this.file(space, ids[index]),
          item,
          signed.find((target) => target.mediaId === item.id)!,
          undefined,
          signal,
        );
    } catch (error) {
      client.assertBusinessContext(context);
      if (error instanceof ServiceApiError && error.code.startsWith('PUBLICATION_UPLOAD'))
        fail('image_upload', '사진을 서버에 올리지 못했습니다. 잠시 후 [저장]을 눌러 주세요.');
      throw error;
    }
    return files;
  }

  // The server's people and places.

  /** Reads what the server keeps. Readers at the same time share one request. */
  private readSaved(): Promise<PersonaImages[]> {
    if (this.listing) return this.listing;
    const listing = this.fetchSaved().finally(() => {
      if (this.listing === listing) this.listing = null;
    });
    this.listing = listing;
    return listing;
  }
  private async fetchSaved(): Promise<PersonaImages[]> {
    const { client } = this.options;
    const context = await client.getBusinessContext();
    const raw = await client.personaImageRequest(context, 'list');
    const photos = new Map<string, SavedPhoto>();
    const photo = (key: string, url: unknown) => {
      if (typeof url !== 'string' || !signedS3Url(url)) return unreadable();
      const id = createHash('sha256').update(key).digest('hex').slice(0, 32);
      photos.set(id, { url, data: this.photos.get(id)?.data });
      return photoUrl(id);
    };
    if (!isObject(raw) || !Array.isArray(raw.personas)) return unreadable();
    const personas = raw.personas.map((row: unknown): PersonaImages => {
      if (!isObject(row) || !uuid(row.personaId) || !Array.isArray(row.places)) return unreadable();
      const { personaId, person } = row;
      const places = row.places.map((place: unknown) => {
        if (!isObject(place) || !uuid(place.id) || typeof place.name !== 'string')
          return unreadable();
        return { id: place.id, name: place.name, url: photo(`place\n${place.id}`, place.url) };
      });
      if (person === null) return { personaId, person, places };
      if (!isObject(person) || typeof person.description !== 'string') return unreadable();
      if (!Array.isArray(person.images)) return unreadable();
      const { description } = person;
      const images: unknown[] = person.images;
      const photos = PERSON_ROLES.map((role) => {
        const image = images.find((item) => isObject(item) && item.role === role);
        const key = `person\n${personaId}\n${String(person.version)}\n${role}`;
        return { role, url: photo(key, isObject(image) ? image.url : null) };
      });
      return { personaId, person: { description, photos }, places };
    });
    client.assertBusinessContext(context);
    this.photos = photos;
    this.saved = personas;
    return personas;
  }
  /** A saved photo, kept in memory once read. An address that ended is asked for again once. */
  private savedPhoto(id: string): Promise<Buffer> {
    const photo = this.photos.get(id);
    if (!photo) return Promise.reject(new Error('unknown photo'));
    photo.data ??= (async () => {
      try {
        return await this.download(photo.url);
      } catch {
        await this.readSaved();
        return this.download(this.photos.get(id)!.url);
      }
    })().catch((error: unknown) => {
      for (const known of [photo, this.photos.get(id)]) if (known) known.data = undefined;
      throw error;
    });
    return photo.data;
  }
  private async download(url: string, stop?: AbortSignal): Promise<Buffer> {
    const timeout = AbortSignal.timeout(30_000);
    const response = await (this.options.fetch ?? fetch)(url, {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: stop ? AbortSignal.any([stop, timeout]) : timeout,
    });
    if (!response.ok) throw new Error('photo not readable');
    return Buffer.from(await response.arrayBuffer());
  }

  // This PC's files.

  private space(ownerId: string, personaId: string, name?: string): Space {
    const partition = DailyMediaLibrary.partition({ service: this.options.service, ownerId });
    return this.spaceIn(partition, personaId, name);
  }
  private spaceIn(partition: string, personaId: string, name = personaId): Space {
    return {
      partition,
      personaId,
      directory: join(this.options.userData, 'image-studio', partition, name),
    };
  }
  private file(space: Space, id: string, ext = 'jpg'): string {
    return join(space.directory, `${id}.${ext}`);
  }
  /** One of this PC's photos as a request carries it, made small enough to send. */
  private async encoded(space: Space, id: string): Promise<string> {
    const small = newId();
    try {
      await this.options.toJpeg(this.file(space, id), this.file(space, small));
      return (await readFile(this.file(space, small))).toString('base64');
    } finally {
      // A virus scanner may hold the file for a moment; the photo is sent all the same.
      const options = { recursive: true, force: true, maxRetries: 5 };
      await rm(this.file(space, small), options).catch(() => {});
    }
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }
  private async stored(space: Space): Promise<StoredStudio> {
    let text: string;
    try {
      text = await readFile(join(space.directory, 'studio.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyStudio();
      throw error;
    }
    try {
      return { ...emptyStudio(), ...(JSON.parse(text) as Partial<StoredStudio>) };
    } catch {
      // Not readable: these images are only candidates, so it starts over.
      return emptyStudio();
    }
  }
  private read(space: Space): Promise<StoredStudio> {
    return this.serial(() => this.stored(space));
  }
  /** What a persona's windows show: its own studio with the people and places all share. */
  private shown({ partition, personaId }: Space): Promise<StoredStudio> {
    return this.serial(async () => {
      const { people } = await this.stored(this.spaceIn(partition, personaId, PEOPLE));
      const { places } = await this.stored(this.spaceIn(partition, personaId, PLACES));
      return { ...(await this.stored(this.spaceIn(partition, personaId))), people, places };
    });
  }
  /**
   * Changes `studio.json` and deletes the images it no longer names, `made` too when what it was
   * made for is gone.
   */
  private update(
    space: Space,
    change: (studio: StoredStudio) => void | Promise<void>,
    made?: string,
  ): Promise<void> {
    return this.serial(async () => {
      const studio = await this.stored(space);
      const before = [...imagesOf(studio), ...(made ? [`${made}.jpg`] : [])];
      await change(studio);
      const path = join(space.directory, 'studio.json');
      await mkdir(space.directory, { recursive: true, mode: 0o700 });
      // On the disk before it takes the old one's place, so a power loss cannot cut it short.
      await writeFile(`${path}.tmp`, JSON.stringify(studio), { mode: 0o600, flush: true });
      await rename(`${path}.tmp`, path);
      const kept = new Set(imagesOf(studio));
      for (const name of before)
        if (!kept.has(name)) {
          this.files.delete(name.slice(0, 32));
          await rm(join(space.directory, name), { force: true }).catch(() => {});
        }
    });
  }
  private announce(space: Space): void {
    void this.shown(space).then(
      (studio) => {
        if (space.partition === this.current) this.options.onChange(this.view(space, studio));
      },
      () => {},
    );
  }
  private view({ partition, personaId }: Space, studio: StoredStudio): ImageStudioView {
    const own = this.spaceIn(partition, personaId);
    const shared = this.spaceIn(partition, personaId, PEOPLE);
    const spots = this.spaceIn(partition, personaId, PLACES);
    const url = (id: string, ext?: string, space = own) => {
      this.files.set(id, this.file(space, id, ext));
      return photoUrl(id);
    };
    const personUrl = (id: string) => url(id, 'jpg', shared);
    return {
      personaId,
      people: studio.people
        .filter((person) => !person.usedBy)
        .map((person) => ({
          id: person.id,
          url: personUrl(person.id),
          description: person.description,
          views: {
            side: person.side ? personUrl(person.side) : null,
            face: person.face ? personUrl(person.face) : null,
          },
        })),
      places: studio.places.map(({ id, description }) => ({
        id,
        url: url(id, 'jpg', spots),
        description,
      })),
      images: studio.images.map(({ id, ext, description, mediaId }) => ({
        id,
        url: url(id, ext),
        description,
        ...(mediaId ? { mediaId } : {}),
      })),
    };
  }
}

/** The file names of every image a studio names. */
function imagesOf({ people, places, images, outfit }: StoredStudio): string[] {
  return [
    ...[
      ...people.flatMap((person) => [person.id, person.side, person.face]),
      ...places.map((place) => place.id),
      outfit,
    ].flatMap((id) => (id ? [`${id}.jpg`] : [])),
    ...images.map(({ id, ext }) => `${id}.${ext}`),
  ];
}
