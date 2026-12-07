import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DAILY_MEDIA_SCHEME } from '../shared/contracts';
import {
  FACE_HIDES,
  IMAGE_FIELDS,
  IMAGE_JOB_LIMIT,
  IMAGE_TEXT_LIMIT,
  PERSON_GENDER,
  PERSON_ROLES,
  PLACE_NAME_LIMIT,
  type ImageFormKind,
  type ImageItems,
  type ImageJob,
  type ImageResult,
  type ImageShelf,
  type ImageStudioResult,
  type ImageStudioView,
  type PersonaImages,
  type PersonaImagesResult,
  type PersonRole,
  type PersonView,
  type PhotoCrop,
  type PhotoUse,
} from '../shared/persona-images';
import { ViewError } from './collection';
import {
  DailyMediaLibrary,
  isDailyImage,
  stageDailyFile,
  type DailyFileTools,
} from './daily-media';
import type { DailyScope } from './daily-store';
import { exactKeys, isObject } from './managed-threads-store';
import { uuid } from './mobile-publication-data';
import type { PhotoSize } from './photo-jpeg';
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

type Client = Pick<
  ServiceApiClient,
  | 'getBusinessContext'
  | 'assertBusinessContext'
  | 'businessSignal'
  | 'personaImageRequest'
  | 'makeImage'
>;
export interface ImageStudioOptions extends DailyFileTools {
  client: Client;
  userData: string;
  service: string;
  /** Writes a photo as the JPEG the server takes (`launchPhotoToJpeg`). */
  toJpeg(source: string, destination: string, crop?: PhotoCrop): Promise<PhotoSize>;
  /** Opens the OS file picker for one photo; null when it is closed without choosing. */
  pickPhoto(): Promise<string | null>;
  /** The work folder in use now, or null when none is set. */
  workFolder(): string | null;
  /** Opens the OS file picker for images in `folder`; null when it is closed without choosing. */
  pickImages(folder: string): Promise<string[] | null>;
  now?: () => Date;
  /** A persona's studio changed; only called for the employee who is signed in. */
  onChange(view: ImageStudioView): void;
  upload?: typeof uploadPublicationFile;
  /** Reads a saved photo from its signed address. */
  fetch?: typeof fetch;
}

/**
 * What `studio.json` keeps for one persona. Every image is `<id>.jpg` beside it, its id 32 hex
 * characters of a UUID, so the id the server gets for a file or a place is the same on every try.
 */
interface StoredStudio {
  people: {
    id: string;
    /** The items it was made with, as the server keeps them; empty when made from a photo. */
    description: string;
    face?: string;
    profile?: string;
  }[];
  personPhoto: StoredPhoto | null;
  places: { id: string; place: string; preview?: string }[];
  /** `cut` is the part last used as the place, kept so that a repeated save is the same save. */
  placePhoto: (StoredPhoto & { cut?: { id: string; crop: PhotoCrop } }) | null;
  /** The images for posts. One made here has no `name`; a loaded one keeps its file's. */
  images: Record<ImageShelf, StoredImage[]>;
  /** What the images made last wore, newest first. */
  outfits: string[];
}
interface StoredImage {
  id: string;
  ext: string;
  name?: string;
}
interface StoredPhoto extends PhotoSize {
  id: string;
}
const emptyStudio = (): StoredStudio => ({
  people: [],
  personPhoto: null,
  places: [],
  placePhoto: null,
  images: { ai: [], photo: [] },
  outfits: [],
});
/** How many recent outfits the next one is kept apart from. */
const OUTFITS = 10;

/** One persona's folder of one employee. */
interface Space {
  partition: string;
  personaId: string;
  directory: string;
}
interface Job extends ImageJob {
  space: Space;
  abort: AbortController;
}
interface SavedPhoto {
  url: string;
  data?: Promise<Buffer>;
}

const newId = () => randomUUID().replaceAll('-', '');
/** The UUID an image's id was made from. */
const uuidOf = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const photoUrl = (id: string) => `${DAILY_MEDIA_SCHEME}://file/${id}`;
const sameCrop = (a: PhotoCrop, b: PhotoCrop) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

function fail(code: string, message: string): never {
  throw new ViewError(code, message);
}
const invalid = (): never => fail('image_input', '입력한 내용을 확인해 주세요.');
const gone = (): never => fail('image_gone', '사진을 찾을 수 없습니다. 창을 닫고 열어 주세요.');
const unreadable = (): never =>
  fail('INVALID_RESPONSE', '인물·장소 정보를 확인하지 못했습니다. 잠시 후 시도해 주세요.');

/** One typed line as it is sent; empty when nothing was typed. */
function line(value: unknown, limit = IMAGE_TEXT_LIMIT): string {
  if (typeof value !== 'string') return invalid();
  const text = value.trim();
  return [...text].length > limit || /[\p{Cc}\p{Cs}]/u.test(text) ? invalid() : text;
}
/** The filled items of a form; the server decides the ones left out. */
export function imageItems(kind: ImageFormKind, value: unknown): ImageItems {
  if (!isObject(value)) return invalid();
  const known = IMAGE_FIELDS[kind].map((field) => field.key);
  if (Object.keys(value).some((key) => !known.includes(key))) return invalid();
  return Object.fromEntries(
    known.flatMap((key) => {
      const text = value[key] === undefined ? '' : line(value[key]);
      return text ? [[key, text]] : [];
    }),
  );
}
function photoCrop(value: unknown): PhotoCrop {
  if (
    !isObject(value) ||
    !exactKeys(value, ['x', 'y', 'width', 'height']) ||
    !Object.values(value).every((side) => Number.isSafeInteger(side) && (side as number) >= 0)
  )
    return invalid();
  return {
    x: value.x as number,
    y: value.y as number,
    width: value.width as number,
    height: value.height as number,
  };
}
/** Checks an input's exact keys and its persona. */
function input(value: unknown, keys: string[]): Record<string, unknown> & { personaId: string } {
  if (!isObject(value) || !exactKeys(value, ['personaId', ...keys]) || !uuid(value.personaId))
    return invalid();
  return value as Record<string, unknown> & { personaId: string };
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
 * under `image-studio/<employee>/<persona>/`; what was saved is the server's, and its photos are
 * held in memory only. The server makes every image.
 */
export class ImageStudio {
  private jobs: Job[] = [];
  /** Jobs and saves under way. */
  private readonly pending = new Set<Promise<unknown>>();
  /** Stops a save when the app closes. */
  private closing = new AbortController();
  /** The places the person is being put into, by their persona and place. */
  private readonly previews = new Map<string, Promise<void>>();
  private queue: Promise<unknown> = Promise.resolve();
  /** The signed-in employee's partition; nothing of another one is served or announced. */
  private current: string | null = null;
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
    return this.jobs.some((job) => job.space.personaId === personaId);
  }
  /** What ChatGPT keeps apart from, or goes by, as it writes the items of a form. */
  async about(
    scope: DailyScope,
    personaId: string,
    kind: ImageFormKind,
  ): Promise<{ avoid: string[]; looks?: string }> {
    const saved = this.saved.find((item) => item.personaId === personaId);
    if (kind !== 'image')
      return { avoid: kind === 'place' ? (saved?.places ?? []).map((place) => place.name) : [] };
    const { outfits } = await this.read(this.space(scope.ownerId, personaId));
    const looks = saved?.person?.description;
    return { avoid: outfits, ...(looks ? { looks } : {}) };
  }
  /**
   * The files of chosen images in the order given, with the names their attachments show, and
   * every image on their shelf now.
   */
  async chosen(scope: DailyScope, personaId: string, shelf: ImageShelf, ids: string[]) {
    const space = this.space(scope.ownerId, personaId);
    const images = (await this.read(space)).images[shelf];
    const files = ids.map((id, index) => {
      const image = images.find((item) => item.id === id) ?? gone();
      return {
        path: this.file(space, id, image.ext),
        name: image.name ?? `이미지 ${index + 1}.${image.ext}`,
      };
    });
    return { files, shown: images.map((image) => image.id) };
  }
  /** Drops the images `shown` as a draft was made of some; one finished since then stays. */
  async clear(
    scope: DailyScope,
    personaId: string,
    shelf: ImageShelf,
    shown: string[],
  ): Promise<void> {
    const space = this.space(scope.ownerId, personaId);
    await this.update(space, (studio) => {
      studio.images[shelf] = studio.images[shelf].filter((image) => !shown.includes(image.id));
    });
    this.announce(space);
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
    for (const job of this.jobs) job.abort.abort();
    await Promise.allSettled([...this.pending]);
    this.closing = new AbortController();
  }
  /** Deletes what a removed persona had here. */
  async remove(scope: DailyScope, personaId: string): Promise<void> {
    const { directory } = this.space(scope.ownerId, personaId);
    await this.serial(() => rm(directory, { recursive: true, force: true }));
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
      const space = this.space(context.ownerId, input(value, []).personaId);
      studio = this.view(space, await this.read(space));
    });
    return { ...result, studio };
  }

  makePersonCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const fromPhoto = isObject(value) && value.photo === true;
      const { personaId, items } = input(value, [fromPhoto ? 'photo' : 'items']);
      const described: ImageItems = fromPhoto
        ? {}
        : { ...imageItems('person', items), gender: PERSON_GENDER };
      const space = this.space(context.ownerId, personaId);
      await this.job(space, { kind: 'person', target: null }, async (job) => {
        const photo = (await this.read(space)).personPhoto;
        if (fromPhoto && !photo) return gone();
        const id = await this.make(
          context,
          job,
          'person-candidates',
          photo && fromPhoto
            ? { photo: await this.prepared(space, photo.id) }
            : { items: described },
        );
        const description = IMAGE_FIELDS.person
          .filter((field) => described[field.key])
          .map((field) => `${field.label}: ${described[field.key]}`)
          .join('\n');
        await this.update(space, (studio) => {
          studio.people.push({ id, description });
        });
      });
    });
  }
  makePersonViews(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId } = input(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId);
      await this.job(space, { kind: 'view', target: candidateId as string }, async (job) => {
        for (const view of ['face', 'profile'] as const)
          if (!(await this.person(space, candidateId))[view])
            await this.makeView(await this.renewed(context), job, view, '');
      });
    });
  }
  remakePersonView(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId, view, request } = input(value, [
        'candidateId',
        'view',
        'request',
      ]);
      if (view !== 'face' && view !== 'profile') return invalid();
      const wanted = line(request);
      const space = this.space(context.ownerId, personaId);
      await this.job(space, { kind: 'view', target: candidateId as string, view }, (job) =>
        this.makeView(context, job, view, wanted),
      );
    });
  }
  /** The profile is also made from the face photo, so that both show the same face. */
  private async makeView(
    context: ServiceBusinessContext,
    job: Job,
    view: PersonView,
    request: string,
  ) {
    const { space, target } = job;
    const person = await this.person(space, target);
    const current = request ? person[view] : undefined;
    const id = await this.make(context, job, 'person-views', {
      view,
      front: await this.encoded(space, person.id),
      ...(view === 'profile' && person.face
        ? { face: await this.encoded(space, person.face) }
        : {}),
      ...(current ? { current: await this.encoded(space, current), request } : {}),
    });
    await this.update(
      space,
      (studio) => {
        const kept = studio.people.find((item) => item.id === target);
        if (kept) kept[view] = id;
      },
      id,
    );
    this.announce(space);
  }
  savePerson(value: unknown): Promise<ImageResult> {
    return this.run((context) =>
      this.track(async () => {
        const { personaId, candidateId } = input(value, ['candidateId']);
        const space = this.space(context.ownerId, personaId);
        this.assertMade(space, 'person', 'view');
        const person = await this.person(space, candidateId);
        const { id: front, face, profile } = person;
        if (!face || !profile) return fail('image_views', '다른 각도를 먼저 만들어 주세요.');
        const uploaded = await this.uploadAll(context, space, [front, face, profile]);
        await this.options.client.personaImageRequest(context, 'person', personaId, {
          description: person.description,
          images: uploaded.map((file, index) => ({ role: PERSON_ROLES[index], ...file })),
        });
        await this.update(space, (studio) => {
          studio.people = [];
          studio.personPhoto = null;
        });
        this.announce(space);
      }),
    );
  }

  makePlaceCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, items: typed } = input(value, ['items']);
      const items = imageItems('place', typed);
      const space = this.space(context.ownerId, personaId);
      await this.job(space, { kind: 'place', target: null }, async (job) => {
        const id = await this.make(context, job, 'place-candidates', { items });
        await this.update(space, (studio) => {
          studio.places.push({ id, place: items.place ?? '' });
        });
      });
    });
  }
  previewPlace(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId } = input(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId);
      const key = `${space.directory}\n${JSON.stringify(candidateId)}`;
      // Asked again for the same place: the image under way is the answer, also when it fails.
      for (let running; (running = this.previews.get(key));) await running;
      const preview = this.makePreview(context, space, candidateId).finally(() =>
        this.previews.delete(key),
      );
      this.previews.set(key, preview);
      await preview;
    });
  }
  private async makePreview(context: ServiceBusinessContext, space: Space, candidateId: unknown) {
    const { id, preview } = await this.place(space, candidateId);
    if (preview) return;
    await this.job(space, { kind: 'preview', target: id }, async (job) => {
      const made = await this.make(context, job, 'place-previews', {
        photo: await this.encoded(space, id),
      });
      await this.update(
        space,
        (studio) => {
          const place = studio.places.find((item) => item.id === id);
          if (place) place.preview = made;
        },
        made,
      );
    });
  }
  savePlace(value: unknown): Promise<ImageResult> {
    return this.run((context) =>
      this.track(async () => {
        const { personaId, name: typed, source } = input(value, ['name', 'source']);
        const name = line(typed, PLACE_NAME_LIMIT);
        if (!name) return invalid();
        const space = this.space(context.ownerId, personaId);
        this.assertMade(space, 'place');
        const id = await this.placeSource(space, source);
        const [image] = await this.uploadAll(context, space, [id]);
        await this.options.client.personaImageRequest(
          context,
          'place',
          personaId,
          { name, image },
          uuidOf(id),
        );
        await this.update(space, (studio) => {
          studio.places = [];
          studio.placePhoto = null;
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

  pickPhoto(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, use } = input(value, ['use']);
      if (use !== 'person' && use !== 'place') return invalid();
      const path = await this.options.pickPhoto();
      if (!path) return 'cancelled';
      await this.keepPhoto(this.space(context.ownerId, personaId), use, path);
    });
  }
  addPhoto(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, use, path } = input(value, ['use', 'path']);
      if ((use !== 'person' && use !== 'place') || typeof path !== 'string' || !path)
        return invalid();
      await this.keepPhoto(this.space(context.ownerId, personaId), use, path);
    });
  }
  removePhoto(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, use } = input(value, ['use']);
      if (use !== 'person' && use !== 'place') return invalid();
      const space = this.space(context.ownerId, personaId);
      await this.update(space, (studio) => {
        studio[use === 'person' ? 'personPhoto' : 'placePhoto'] = null;
      });
      this.announce(space);
    });
  }
  private async keepPhoto(space: Space, use: PhotoUse, path: string) {
    const id = newId();
    await mkdir(space.directory, { recursive: true, mode: 0o700 });
    const size = await this.options.toJpeg(path, this.file(space, id));
    await this.update(space, (studio) => {
      studio[use === 'person' ? 'personPhoto' : 'placePhoto'] = { id, ...size };
    });
    this.announce(space);
  }

  makeImage(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const fields = input(value, ['place', 'hide', 'hideText', 'items']);
      const { place, hide } = fields;
      if (!isObject(place) || typeof hide !== 'string' || !Object.hasOwn(FACE_HIDES, hide))
        return invalid();
      const spot = exactKeys(place, ['id'])
        ? uuid(place.id)
          ? { id: place.id }
          : invalid()
        : exactKeys(place, ['text'])
          ? { text: line(place.text) }
          : invalid();
      const hideText = line(fields.hideText);
      const items = imageItems('image', fields.items);
      const space = this.space(context.ownerId, fields.personaId);
      await this.job(space, { kind: 'image', target: null, shelf: 'ai' }, async (job) => {
        const id = await this.make(context, job, 'images', {
          place: spot,
          hide,
          ...(hide === 'own' && hideText ? { hideText } : {}),
          items,
        });
        await this.update(space, (studio) => {
          studio.images.ai.push({ id, ext: 'jpg' });
          if (items.outfit)
            studio.outfits = [
              items.outfit,
              ...studio.outfits.filter((outfit) => outfit !== items.outfit),
            ].slice(0, OUTFITS);
        });
      });
    });
  }
  changePose(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, imageId: target, pose: typed } = input(value, ['imageId', 'pose']);
      const pose = line(typed);
      const space = this.space(context.ownerId, personaId);
      const { shelf, image } = await this.image(space, target);
      await this.job(space, { kind: 'image', target: image.id, shelf }, async (job) => {
        const photo = await this.encoded(space, image.id, image.ext);
        const id = await this.make(context, job, 'images', { photo, pose });
        await this.update(space, (studio) => {
          const images = studio.images[shelf];
          const at = images.findIndex((item) => item.id === image.id);
          // A draft made meanwhile emptied the shelf; the new image still shows there.
          images.splice(at < 0 ? images.length : at + 1, 0, { id, ext: 'jpg' });
        });
      });
    });
  }
  saveImage(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, imageId: target, name } = input(value, ['imageId', 'name']);
      const space = this.space(context.ownerId, personaId);
      const { image } = await this.image(space, target);
      const folder = await this.folder(name);
      const now = (this.options.now ?? (() => new Date()))();
      const two = (part: number) => String(part).padStart(2, '0');
      const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
      const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
      const file = join(folder, `${basename(folder)}_${date}_${time}`);
      for (let copy = 1; ; copy += 1)
        try {
          await copyFile(
            this.file(space, image.id, image.ext),
            `${file}${copy > 1 ? `_${copy}` : ''}.${image.ext}`,
            constants.COPYFILE_EXCL,
          );
          return;
        } catch (error) {
          // Another image saved within the same second.
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || copy === 100) throw error;
        }
    });
  }
  pickImages(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, name } = input(value, ['name']);
      const paths = await this.options.pickImages(await this.folder(name));
      if (!paths?.length) return 'cancelled';
      await this.load(this.space(context.ownerId, personaId), paths);
    });
  }
  addImages(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, paths } = input(value, ['paths']);
      if (
        !Array.isArray(paths) ||
        paths.length < 1 ||
        !paths.every((path) => typeof path === 'string' && path !== '')
      )
        return invalid();
      await this.load(this.space(context.ownerId, personaId), paths as string[]);
    });
  }
  /** Copies image files behind the loaded ones, by the rules of a post's attachments; all or none. */
  private async load(space: Space, paths: string[]) {
    if (!paths.every(isDailyImage))
      fail('image_format', '이미지만 불러올 수 있습니다. JPG·PNG·WEBP 파일을 고르세요.');
    if (paths.length > 100) fail('image_count', '이미지는 한 번에 100장까지 불러올 수 있습니다.');
    await mkdir(space.directory, { recursive: true, mode: 0o700 });
    const created: string[] = [];
    const loaded: StoredImage[] = [];
    const { signal } = new AbortController();
    try {
      for (const path of paths) {
        const file = await stageDailyFile(path, space.directory, this.options, signal, created);
        loaded.push({ id: file.id, ext: file.ext, name: file.name });
      }
    } catch (error) {
      await Promise.all(created.map((path) => rm(path, { force: true }).catch(() => {})));
      throw error;
    }
    await this.update(space, (studio) => {
      studio.images.photo.push(...loaded);
    });
    this.announce(space);
  }
  private async image(
    space: Space,
    id: unknown,
  ): Promise<{ shelf: ImageShelf; image: StoredImage }> {
    const { images } = await this.read(space);
    for (const shelf of ['ai', 'photo'] as const) {
      const image = images[shelf].find((item) => item.id === id);
      if (image) return { shelf, image };
    }
    return gone();
  }
  /** The persona's folder of saved images in the work folder, made when it is not there. */
  private async folder(name: unknown): Promise<string> {
    if (typeof name !== 'string') return invalid();
    const root = this.options.workFolder();
    if (!root) return fail('image_folder', '작업 폴더를 먼저 지정해 주세요.');
    const folder = join(root, '일상 이미지', imageFolderName(name));
    await mkdir(folder, { recursive: true });
    return folder;
  }

  // The work shared by the actions above.

  private async run(
    action: (context: ServiceBusinessContext) => Promise<'cancelled' | void>,
  ): Promise<ImageResult> {
    try {
      const context = await this.options.client.getBusinessContext();
      this.owner(context.ownerId);
      return { status: (await action(context)) ?? 'ok', problem: null };
    } catch (error) {
      return { status: 'error', problem: safeProblem(error) };
    }
  }
  /** The same employee's login as it is now; a connection check may have replaced it meanwhile. */
  private async renewed(context: ServiceBusinessContext): Promise<ServiceBusinessContext> {
    const now = await this.options.client.getBusinessContext();
    return now.ownerId === context.ownerId
      ? now
      : fail('AUTH_CHANGED', '로그인이 변경되었습니다. 다시 확인해 주세요.');
  }
  private track<T>(work: () => Promise<T>): Promise<T> {
    const running = work().finally(() => this.pending.delete(running));
    this.pending.add(running);
    return running;
  }
  /** Runs `work` as one of the employee's images being made, within the limit. */
  private job(
    space: Space,
    kind: Omit<ImageJob, 'id'>,
    work: (job: Job) => Promise<void>,
  ): Promise<void> {
    if (this.running(space) >= IMAGE_JOB_LIMIT)
      return fail(
        'image_busy',
        `이미지는 한 번에 ${IMAGE_JOB_LIMIT}장까지 만듭니다. 만드는 중인 이미지가 끝난 뒤 시도해 주세요.`,
      );
    const job: Job = { id: newId(), ...kind, space, abort: new AbortController() };
    this.jobs.push(job);
    this.announce(space);
    return this.track(async () => {
      try {
        await work(job);
      } finally {
        this.jobs = this.jobs.filter((item) => item !== job);
        this.announce(space);
      }
    });
  }
  /** A save empties the candidates, so none of these kinds may still be under way. */
  private assertMade(space: Space, ...kinds: ImageJob['kind'][]): void {
    if (
      this.jobs.some((job) => job.space.directory === space.directory && kinds.includes(job.kind))
    )
      fail('image_busy', '만드는 중인 사진이 끝난 뒤 저장해 주세요.');
  }
  private running(space: Space): number {
    return this.jobs.filter((job) => job.space.partition === space.partition).length;
  }
  /**
   * Has the server make one image and writes it into the folder of the employee who asked for it,
   * also when the connection check failed or someone else signed in meanwhile.
   */
  private async make(
    context: ServiceBusinessContext,
    { space, abort }: Job,
    operation: ImageOperation,
    body: Record<string, unknown>,
  ): Promise<string> {
    const image = await this.options.client.makeImage(
      context,
      operation,
      space.personaId,
      body,
      abort.signal,
    );
    const id = newId();
    await mkdir(space.directory, { recursive: true, mode: 0o700 });
    await writeFile(this.file(space, id), image, { flag: 'wx', mode: 0o600 });
    return id;
  }
  private async person(space: Space, id: unknown) {
    return (await this.read(space)).people.find((item) => item.id === id) ?? gone();
  }
  private async place(space: Space, id: unknown) {
    return (await this.read(space)).places.find((item) => item.id === id) ?? gone();
  }
  /** The chosen candidate, or the part of the uploaded photo, cut out when it is a new part. */
  private async placeSource(space: Space, source: unknown): Promise<string> {
    if (!isObject(source)) return invalid();
    if (exactKeys(source, ['candidateId'])) return (await this.place(space, source.candidateId)).id;
    if (!exactKeys(source, ['crop'])) return invalid();
    const crop = photoCrop(source.crop);
    const photo = (await this.read(space)).placePhoto ?? gone();
    if (photo.cut && sameCrop(photo.cut.crop, crop)) return photo.cut.id;
    const id = newId();
    await this.options.toJpeg(this.file(space, photo.id), this.file(space, id), crop);
    await this.update(
      space,
      (kept) => {
        if (kept.placePhoto?.id === photo.id) kept.placePhoto.cut = { id, crop };
      },
      id,
    );
    return id;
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
      const role = (name: PersonRole) => {
        const image = images.find((item) => isObject(item) && item.role === name);
        return photo(
          `person\n${personaId}\n${String(person.version)}\n${name}`,
          isObject(image) ? image.url : null,
        );
      };
      return {
        personaId,
        person: {
          description,
          front: role('front'),
          face: role('face'),
          profile: role('profile'),
        },
        places,
      };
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
  private async download(url: string): Promise<Buffer> {
    const response = await (this.options.fetch ?? fetch)(url, {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error('photo not readable');
    return Buffer.from(await response.arrayBuffer());
  }

  // This PC's files.

  private space(ownerId: string, personaId: string): Space {
    const partition = DailyMediaLibrary.partition({ service: this.options.service, ownerId });
    return {
      partition,
      personaId,
      directory: join(this.options.userData, 'image-studio', partition, personaId),
    };
  }
  private file(space: Space, id: string, ext = 'jpg'): string {
    return join(space.directory, `${id}.${ext}`);
  }
  /** One of this PC's photos as the request carries it. */
  private async prepared(space: Space, id: string): Promise<string> {
    return (await readFile(this.file(space, id))).toString('base64');
  }
  /** Like `prepared`, for an image the server made: it is made small enough to send first. */
  private async encoded(space: Space, id: string, ext?: string): Promise<string> {
    const small = newId();
    try {
      await this.options.toJpeg(this.file(space, id, ext), this.file(space, small));
      return await this.prepared(space, small);
    } finally {
      await rm(this.file(space, small), { force: true });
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
      // A file cut short by a power loss: these images are only candidates, so it starts over.
      return emptyStudio();
    }
  }
  private read(space: Space): Promise<StoredStudio> {
    return this.serial(() => this.stored(space));
  }
  /**
   * Changes `studio.json` and deletes the images it no longer names, `made` too when what it was
   * made for is gone.
   */
  private update(
    space: Space,
    change: (studio: StoredStudio) => void,
    made?: string,
  ): Promise<void> {
    return this.serial(async () => {
      const studio = await this.stored(space);
      const before = [...imagesOf(studio), ...(made ? [`${made}.jpg`] : [])];
      change(studio);
      const path = join(space.directory, 'studio.json');
      await mkdir(space.directory, { recursive: true, mode: 0o700 });
      await writeFile(`${path}.tmp`, JSON.stringify(studio), { mode: 0o600 });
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
    void this.read(space).then(
      (studio) => {
        if (space.partition === this.current) this.options.onChange(this.view(space, studio));
      },
      () => {},
    );
  }
  private view(space: Space, studio: StoredStudio): ImageStudioView {
    const url = (id: string, ext?: string) => {
      this.files.set(id, this.file(space, id, ext));
      return photoUrl(id);
    };
    const { personPhoto, placePhoto } = studio;
    const photo = ({ id, width, height }: StoredPhoto) => ({ id, url: url(id), width, height });
    const shelf = (images: StoredImage[]) =>
      images.map(({ id, ext, name }) => ({ id, url: url(id, ext), loaded: name !== undefined }));
    return {
      personaId: space.personaId,
      people: studio.people.map((person) => ({
        id: person.id,
        url: url(person.id),
        views: {
          face: person.face ? url(person.face) : null,
          profile: person.profile ? url(person.profile) : null,
        },
      })),
      personPhoto: personPhoto && photo(personPhoto),
      places: studio.places.map((place) => ({
        id: place.id,
        url: url(place.id),
        place: place.place,
        preview: place.preview ? url(place.preview) : null,
      })),
      placePhoto: placePhoto && photo(placePhoto),
      images: { ai: shelf(studio.images.ai), photo: shelf(studio.images.photo) },
      jobs: this.jobs
        .filter((job) => job.space.directory === space.directory)
        .map(({ id, kind, target, view, shelf: to }) => ({
          id,
          kind,
          target,
          ...(view ? { view } : {}),
          ...(to ? { shelf: to } : {}),
        })),
      running: this.running(space),
    };
  }
}

/** The file names of every image a studio names. */
function imagesOf({ people, personPhoto, places, placePhoto, images }: StoredStudio): string[] {
  return [
    ...[
      ...people.flatMap((person) => [person.id, person.face, person.profile]),
      personPhoto?.id,
      ...places.flatMap((place) => [place.id, place.preview]),
      placePhoto?.id,
      placePhoto?.cut?.id,
    ].flatMap((id) => (id ? [`${id}.jpg`] : [])),
    ...[...images.ai, ...images.photo].map(({ id, ext }) => `${id}.${ext}`),
  ];
}

/** A persona's name as a folder Windows accepts. */
export function imageFolderName(name: string): string {
  const safe = name.replace(/[<>:"/\\|?*\p{Cc}\p{Cs}]/gu, '_').replace(/^\s+|[\s.]+$/g, '');
  if (!safe) return '페르소나';
  return /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i.test(safe)
    ? `_${safe}`
    : safe;
}
