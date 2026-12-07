import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DAILY_MEDIA_SCHEME } from '../shared/contracts';
import {
  currentWays,
  FACE_HIDES,
  IMAGE_FIELDS,
  IMAGE_JOB_LIMIT,
  IMAGE_TEXT_LIMIT,
  PERSON_GENDER,
  PERSON_ROLES,
  PLACE_NAME_LIMIT,
  START_WAYS,
  type ImageField,
  type ImageItems,
  type ImageJob,
  type ImageResult,
  type ImageShelf,
  type ImageStudioResult,
  type ImageStudioView,
  type ImageVia,
  type ImageWays,
  type PersonaImages,
  type PersonaImagesResult,
  type PersonView,
  type PhotoCrop,
  type WrittenFormKind,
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
import {
  SubscriptionLimitError,
  type MadeImage,
  type SubscriptionImages,
  type SubscriptionPlan,
} from './subscription-image';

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
  /** The employee's own ChatGPT. */
  subscription: Pick<SubscriptionImages, 'make'>;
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
 * What `studio.json` keeps: `people` in the folder the employee's personas share, everything else
 * in the folder of one persona. Every image is `<id>.jpg` beside it (one for a post keeps its own
 * type), its id 32 hex characters of a UUID, so the id the server gets for a file or a place is the
 * same on every try.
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
  places: [],
  placePhoto: null,
  images: { ai: [], photo: [] },
  outfits: [],
});
/** How many recent outfits the next one is kept apart from. */
const OUTFITS = 10;

/** The folder of the people, beside those of the personas. */
const PEOPLE = 'people';

/** One persona's folder of one employee, or the shared one of the people. */
interface Space {
  partition: string;
  /** The persona the work is for, also in the shared folder. */
  personaId: string;
  directory: string;
}
interface Job extends ImageJob {
  space: Space;
  via: ImageVia;
  abort: AbortController;
}
/** This PC's photos that go with a request, by the name of their field. */
type JobPhotos = Partial<Record<'photo' | 'front' | 'current', { id: string; ext?: string }>>;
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
/** Like `input`, for an image to be made, which also says what makes it. */
function makeInput(value: unknown, keys: string[]): ReturnType<typeof input> & { via: ImageVia } {
  const fields = input(value, ['via', ...keys]);
  if (fields.via !== 'subscription' && fields.via !== 'api') return invalid();
  return fields as ReturnType<typeof input> & { via: ImageVia };
}

/** Where a photo from head to toe is taken and how the face is hidden, as the server takes them. */
function fullScene({ place, hide, hideText: typed }: Record<string, unknown>) {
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
  return { place: spot, hide, ...(hide === 'own' && hideText ? { hideText } : {}) };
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
      if (field === 'photo' || field === 'front' || field === 'current') return { field };
      return typeof url === 'string' && signedS3Url(url) ? { url } : unreadable();
    }),
  };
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
 * under `image-studio/<employee>/<persona>/`, and the people every persona chooses from under
 * `image-studio/<employee>/people/`; what was saved is the server's, and its photos are held in
 * memory only. The employee's ChatGPT makes an image, or the server when staff ask it to;
 * nothing goes from one to the other by itself.
 */
export class ImageStudio {
  private jobs: Job[] = [];
  /** Jobs and saves under way. */
  private readonly pending = new Set<Promise<unknown>>();
  /** The candidates being saved as the person of a persona. */
  private readonly savingPeople = new Set<{ id: unknown }>();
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
  /** What the last tries showed about the two ways to make an image. */
  private lastWays: ImageWays = START_WAYS;

  constructor(private readonly options: ImageStudioOptions) {}

  /** An image is being made or a person or place is being saved. */
  get active(): boolean {
    return this.pending.size > 0;
  }
  busy(personaId: string): boolean {
    return this.jobs.some((job) => job.space.personaId === personaId);
  }
  /** ChatGPT is making an image, so its login must not change. */
  get subscribing(): boolean {
    return this.jobs.some((job) => job.via === 'subscription');
  }
  /** Starts over as someone signs in to ChatGPT, whose limits are their own. */
  resetWays(): void {
    this.lastWays = START_WAYS;
  }
  private get ways(): ImageWays {
    return currentWays(this.lastWays, this.now().getTime());
  }
  private now(): Date {
    return (this.options.now ?? (() => new Date()))();
  }
  /** What ChatGPT keeps apart from, or goes by, as it writes the items of a form. */
  async about(
    scope: DailyScope,
    personaId: string,
    kind: WrittenFormKind,
  ): Promise<{ avoid: string[]; looks?: string }> {
    const saved = this.saved.find((item) => item.personaId === personaId);
    if (kind === 'place') return { avoid: (saved?.places ?? []).map((place) => place.name) };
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
    this.resetWays();
  }
  /** Stops the images being made; what is already on this PC stays. */
  async cancelAndWait(): Promise<void> {
    this.closing.abort();
    for (const job of this.jobs) job.abort.abort();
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
      const space = this.space(context.ownerId, input(value, []).personaId);
      studio = this.view(space, await this.shown(space));
    });
    return { ...result, studio };
  }

  makePersonCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, via, items: typed } = makeInput(value, ['items']);
      const items: ImageItems = {
        ...imageItems(IMAGE_FIELDS.person, typed),
        gender: PERSON_GENDER,
      };
      const space = this.space(context.ownerId, personaId, PEOPLE);
      await this.personJob(space, via, { kind: 'person', target: null }, async (job) => {
        const { id } = await this.make(context, job, 'person-candidates', { items });
        const description = IMAGE_FIELDS.person
          .filter((field) => items[field.key])
          .map((field) => `${field.label}: ${items[field.key]}`)
          .join('\n');
        await this.update(space, (studio) => {
          studio.people.push({ id, description });
        });
      });
    });
  }
  makePersonViews(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, via, candidateId } = makeInput(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId, PEOPLE);
      const kind = { kind: 'view', target: candidateId as string } as const;
      await this.personJob(space, via, kind, async (job) => {
        for (const view of ['side', 'face'] as const)
          if (!(await this.person(space, candidateId))[view])
            await this.makeView(await this.renewed(context), job, view, '');
      });
    });
  }
  remakePersonView(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, via, candidateId, view, request } = makeInput(value, [
        'candidateId',
        'view',
        'request',
      ]);
      if (view !== 'side' && view !== 'face') return invalid();
      const wanted = line(request);
      const space = this.space(context.ownerId, personaId, PEOPLE);
      const kind = { kind: 'view', target: candidateId as string, view } as const;
      await this.personJob(space, via, kind, (job) => this.makeView(context, job, view, wanted));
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
  /** The people are one list, so one of them or of their angles is made at a time. */
  private personJob(...[space, via, kind, work]: Parameters<ImageStudio['job']>): Promise<void> {
    if (this.making(space, 'person', 'view'))
      return fail('image_busy', '만드는 중인 인물 사진이 끝난 뒤 시도해 주세요.');
    return this.job(space, via, kind, work);
  }
  private async makeView(
    context: ServiceBusinessContext,
    job: Job,
    view: PersonView,
    request: string,
  ) {
    const { space, target } = job;
    const person = await this.person(space, target);
    const current = request ? person[view] : undefined;
    const { id } = await this.make(
      context,
      job,
      'person-views',
      { view, ...(current ? { request } : {}) },
      { front: { id: person.id }, ...(current ? { current: { id: current } } : {}) },
    );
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
  deletePersonCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, candidateId } = input(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId, PEOPLE);
      await this.update(space, (studio) => {
        if ([...this.savingPeople].some((person) => person.id === candidateId))
          fail('image_busy', '이 후보를 저장하고 있어 삭제할 수 없습니다.');
        if (
          this.jobs.some(
            (job) =>
              job.space.directory === space.directory &&
              job.kind === 'view' &&
              job.target === candidateId,
          )
        )
          fail('image_busy', '이 후보의 다른 각도를 다 만든 뒤 삭제해 주세요.');
        studio.people = studio.people.filter((person) => person.id !== candidateId);
      });
      this.announce(space);
    });
  }
  savePerson(value: unknown): Promise<ImageResult> {
    return this.run((context) =>
      this.track(async () => {
        const { personaId, candidateId } = input(value, ['candidateId']);
        const space = this.space(context.ownerId, personaId, PEOPLE);
        this.assertMade(space, 'person', 'view');
        const saving = { id: candidateId };
        this.savingPeople.add(saving);
        try {
          const { id, description, side, face } = await this.person(space, candidateId);
          if (!side || !face) return fail('image_views', '다른 각도를 먼저 만들어 주세요.');
          // In the order of `PERSON_ROLES`.
          const uploaded = await this.uploadAll(context, space, [id, side, face]);
          await this.options.client.personaImageRequest(context, 'person', personaId, {
            description,
            images: uploaded.map((file, index) => ({ role: PERSON_ROLES[index], ...file })),
          });
          await this.use(space, id);
          this.announce(space);
        } finally {
          this.savingPeople.delete(saving);
        }
      }),
    );
  }

  makePlaceCandidate(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, via, items: typed } = makeInput(value, ['items']);
      const items = imageItems(IMAGE_FIELDS.place, typed);
      const space = this.space(context.ownerId, personaId);
      await this.job(space, via, { kind: 'place', target: null }, async (job) => {
        const { id } = await this.make(context, job, 'place-candidates', { items });
        await this.update(space, (studio) => {
          studio.places.push({ id, place: items.place ?? '' });
        });
      });
    });
  }
  previewPlace(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, via, candidateId } = makeInput(value, ['candidateId']);
      const space = this.space(context.ownerId, personaId);
      const key = `${space.directory}\n${JSON.stringify(candidateId)}`;
      // Asked again for the same place: the image under way is the answer, also when it fails.
      for (let running; (running = this.previews.get(key));) await running;
      const preview = this.makePreview(context, space, via, candidateId).finally(() =>
        this.previews.delete(key),
      );
      this.previews.set(key, preview);
      await preview;
    });
  }
  private async makePreview(
    context: ServiceBusinessContext,
    space: Space,
    via: ImageVia,
    candidateId: unknown,
  ) {
    const { id, preview } = await this.place(space, candidateId);
    if (preview) return;
    await this.job(space, via, { kind: 'preview', target: id }, async (job) => {
      const { id: made } = await this.make(context, job, 'place-previews', {}, { photo: { id } });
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
      const { personaId } = input(value, []);
      const path = await this.options.pickPhoto();
      if (!path) return 'cancelled';
      await this.keepPhoto(this.space(context.ownerId, personaId), path);
    });
  }
  addPhoto(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const { personaId, path } = input(value, ['path']);
      if (typeof path !== 'string' || !path) return invalid();
      await this.keepPhoto(this.space(context.ownerId, personaId), path);
    });
  }
  removePhoto(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const space = this.space(context.ownerId, input(value, []).personaId);
      await this.update(space, (studio) => {
        studio.placePhoto = null;
      });
      this.announce(space);
    });
  }
  private async keepPhoto(space: Space, path: string) {
    const id = newId();
    await mkdir(space.directory, { recursive: true, mode: 0o700 });
    const size = await this.options.toJpeg(path, this.file(space, id));
    await this.update(space, (studio) => {
      studio.placePhoto = { id, ...size };
    });
    this.announce(space);
  }

  makeImage(value: unknown): Promise<ImageResult> {
    return this.run(async (context) => {
      const air = isObject(value) && value.shot === 'air';
      const fields = makeInput(value, [
        'shot',
        ...(air ? ['ground'] : ['place', 'hide', 'hideText']),
        'items',
      ]);
      if (!air && fields.shot !== 'full') return invalid();
      const scene = air
        ? { shot: 'air', ground: line(fields.ground) }
        : { shot: 'full', ...fullScene(fields) };
      const items = imageItems(IMAGE_FIELDS.image, fields.items);
      const space = this.space(context.ownerId, fields.personaId);
      const kind = { kind: 'image', target: null, shelf: 'ai' } as const;
      await this.job(space, fields.via, kind, async (job) => {
        const made = await this.make(context, job, 'images', { ...scene, items });
        await this.update(space, (studio) => {
          studio.images.ai.push(made);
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
      const {
        personaId,
        via,
        imageId: target,
        pose: typed,
      } = makeInput(value, ['imageId', 'pose']);
      const pose = line(typed);
      const space = this.space(context.ownerId, personaId);
      const { shelf, image } = await this.image(space, target);
      await this.job(space, via, { kind: 'image', target: image.id, shelf }, async (job) => {
        const made = await this.make(context, job, 'images', { pose }, { photo: image });
        await this.update(space, (studio) => {
          const images = studio.images[shelf];
          const at = images.findIndex((item) => item.id === image.id);
          // A draft made meanwhile emptied the shelf; the new image still shows there.
          images.splice(at < 0 ? images.length : at + 1, 0, made);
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
      const now = this.now();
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
    via: ImageVia,
    kind: Omit<ImageJob, 'id'>,
    work: (job: Job) => Promise<void>,
  ): Promise<void> {
    const { api, until } = this.ways;
    if (via === 'api' && !api) return fail('image_api_off', '지금은 내 구독으로 만들 수 있습니다.');
    if (via === 'subscription' && until !== null) throw new SubscriptionLimitError(until);
    if (this.running(space) >= IMAGE_JOB_LIMIT)
      return fail(
        'image_busy',
        `이미지는 한 번에 ${IMAGE_JOB_LIMIT}장까지 만듭니다. 만드는 중인 이미지가 끝난 뒤 시도해 주세요.`,
      );
    const job: Job = { id: newId(), ...kind, space, via, abort: new AbortController() };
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
  private making(space: Space, ...kinds: ImageJob['kind'][]): boolean {
    return this.jobs.some(
      (job) => job.space.directory === space.directory && kinds.includes(job.kind),
    );
  }
  /**
   * A save waits for these kinds: a saved place empties its candidates, and a new angle replaces a
   * photo that would be on its way to the server.
   */
  private assertMade(space: Space, ...kinds: ImageJob['kind'][]): void {
    if (this.making(space, ...kinds))
      fail('image_busy', '만드는 중인 사진이 끝난 뒤 저장해 주세요.');
  }
  private running(space: Space): number {
    return this.jobs.filter((job) => job.space.partition === space.partition).length;
  }
  /**
   * Makes one image and writes it into the folder of the employee who asked for it, also when the
   * connection check failed or someone else signed in meanwhile. An image for a post stays exactly
   * as it was made; a photo to be saved on the server is kept as JPEG.
   */
  private async make(
    context: ServiceBusinessContext,
    job: Job,
    operation: ImageOperation,
    body: Record<string, unknown>,
    photos: JobPhotos = {},
  ): Promise<{ id: string; ext: string }> {
    const { space, abort } = job;
    let image: MadeImage;
    if (job.via === 'subscription')
      image = await this.subscribed(context, job, operation, body, photos);
    else {
      const sent = { ...body };
      for (const [field, photo] of Object.entries(photos))
        sent[field] = await this.encoded(space, photo.id, photo.ext);
      const bytes = await this.options.client.makeImage(
        context,
        operation,
        space.personaId,
        sent,
        abort.signal,
      );
      image = { bytes, ext: 'jpg' };
    }
    const made = { id: newId(), ext: image.ext };
    const path = this.file(space, made.id, made.ext);
    await mkdir(space.directory, { recursive: true, mode: 0o700 });
    await writeFile(path, image.bytes, { flag: 'wx', mode: 0o600 });
    if (operation === 'images' || made.ext === 'jpg') return made;
    const kept = { id: newId(), ext: 'jpg' };
    try {
      await this.options.toJpeg(path, this.file(space, kept.id));
    } finally {
      // A virus scanner may hold the file for a moment; the image is kept all the same.
      await rm(path, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    }
    return kept;
  }
  /** Has the employee's ChatGPT make one image as the server words it, and notes how that went. */
  private async subscribed(
    context: ServiceBusinessContext,
    { space, abort: { signal } }: Job,
    operation: ImageOperation,
    body: Record<string, unknown>,
    photos: JobPhotos,
  ): Promise<MadeImage> {
    const note = (change: (ways: ImageWays) => ImageWays) => {
      if (space.partition === this.current) this.lastWays = change(this.ways);
    };
    const planned = Object.fromEntries(Object.keys(photos).map((field) => [field, true]));
    let raw: unknown;
    try {
      raw = await this.options.client.personaImageRequest(
        context,
        'plan',
        space.personaId,
        { operation, input: { ...body, ...planned } },
        undefined,
        signal,
      );
    } catch (error) {
      return signal.aborted
        ? fail('IMAGE_CANCELLED', '이미지 만들기를 멈췄습니다.')
        : Promise.reject(error);
    }
    const plan = imagePlan(raw);
    const sources = plan.images.map((source) => {
      if ('url' in source) return () => this.download(source.url, signal);
      const photo = photos[source.field] ?? unreadable();
      return () => readFile(this.file(space, photo.id, photo.ext));
    });
    try {
      const image = await this.options.subscription.make(
        plan,
        () => Promise.all(sources.map((read) => read())),
        signal,
      );
      // One that was begun before the limit was met says nothing about it.
      note((ways) => (ways.until === null ? START_WAYS : ways));
      return image;
    } catch (error) {
      if (error instanceof SubscriptionLimitError)
        note(({ until }) => ({ until: error.until ?? until, api: true }));
      else if (!(
        error instanceof ViewError && ['IMAGE_REFUSED', 'IMAGE_CANCELLED'].includes(error.code)
      ))
        note((ways) => ({ ...ways, api: true }));
      throw error;
    }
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
  private async encoded(space: Space, id: string, ext?: string): Promise<string> {
    const small = newId();
    try {
      await this.options.toJpeg(this.file(space, id, ext), this.file(space, small));
      return (await readFile(this.file(space, small))).toString('base64');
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
      // Not readable: these images are only candidates, so it starts over.
      return emptyStudio();
    }
  }
  private read(space: Space): Promise<StoredStudio> {
    return this.serial(() => this.stored(space));
  }
  /** What a persona's windows show: its own studio with the people every persona shares. */
  private shown({ partition, personaId }: Space): Promise<StoredStudio> {
    return this.serial(async () => {
      const { people } = await this.stored(this.spaceIn(partition, personaId, PEOPLE));
      return { ...(await this.stored(this.spaceIn(partition, personaId))), people };
    });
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
    const url = (id: string, ext?: string, space = own) => {
      this.files.set(id, this.file(space, id, ext));
      return photoUrl(id);
    };
    const personUrl = (id: string) => url(id, 'jpg', shared);
    const { placePhoto } = studio;
    const photo = ({ id, width, height }: StoredPhoto) => ({ id, url: url(id), width, height });
    const shelf = (images: StoredImage[]) =>
      images.map(({ id, ext, name }) => ({ id, url: url(id, ext), loaded: name !== undefined }));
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
      places: studio.places.map((place) => ({
        id: place.id,
        url: url(place.id),
        place: place.place,
        preview: place.preview ? url(place.preview) : null,
      })),
      placePhoto: placePhoto && photo(placePhoto),
      images: { ai: shelf(studio.images.ai), photo: shelf(studio.images.photo) },
      jobs: this.jobs
        .filter(({ space }) => [own.directory, shared.directory].includes(space.directory))
        .map(({ id, kind, target, view, shelf: to }) => ({
          id,
          kind,
          target,
          ...(view ? { view } : {}),
          ...(to ? { shelf: to } : {}),
        })),
      running: this.running(own),
      ways: this.ways,
    };
  }
}

/** The file names of every image a studio names. */
function imagesOf({ people, places, placePhoto, images }: StoredStudio): string[] {
  return [
    ...[
      ...people.flatMap((person) => [person.id, person.side, person.face]),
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
