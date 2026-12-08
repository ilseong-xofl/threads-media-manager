import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageStudioView, PersonRole } from '../shared/persona-images';
import type { AiJob } from './ai-work';
import type { CodexExecution } from './codex-connection';
import { ViewError } from './collection';
import { DailyMediaLibrary, stageDailyFile } from './daily-media';
import { launchCropGeneratedImage } from './generated-image-crop';
import { ImageStudio, imageFileName } from './image-studio';
import type { uploadPublicationFile } from './publication-s3-upload';
import { ServiceApiError, type ServiceApiClient } from './service-api';
import type { SubscriptionImages } from './subscription-image';

vi.mock('electron', () => ({ nativeImage: {} }));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const personaId = '0f8fad5b-d9cb-469f-a165-70867728950e';
const placeId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const s3 = (name: string) =>
  `https://test-bucket.s3.ap-northeast-2.amazonaws.com/${name}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=synthetic`;

async function setup() {
  const userData = await mkdtemp(join(tmpdir(), 'tmm-studio-test-'));
  roots.push(userData);
  const login = { ownerId: 'employee-a', epoch: 0 };
  const contexts = new WeakMap<object, number>();
  let made = 0;
  type Make = ServiceApiClient['makeImage'];
  const makeImage = vi.fn<Make>(async () => Buffer.from(`image ${++made}`));
  /** The server's side of the people and places. */
  const saved: { personas: unknown } = { personas: [] };
  /** The server's words for an image, and ChatGPT that makes it. */
  const plan: { images: object[] } & Record<string, unknown> = {
    prompt: ' As worded. ',
    width: 1008,
    height: 1792,
    images: [],
  };
  const photos: string[][] = [];
  const subscribe = vi.fn<SubscriptionImages['make']>(async (_execution, _plan, files) => {
    photos.push(files.map(String));
    return { bytes: Buffer.from(`made ${photos.length}`), ext: 'png' };
  });
  const personaImageRequest = vi.fn<ServiceApiClient['personaImageRequest']>(
    async (_context, operation, _persona, body) => {
      if (operation === 'list') return saved;
      if (operation === 'plan') return plan;
      if (operation !== 'uploads') return {};
      const { files } = body as { files: { id: string; size: number; sha256: string }[] };
      return {
        uploads: files.map((file) => ({
          id: file.id,
          method: 'PUT',
          url: s3(`staging/${file.id}`),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          headers: {
            'content-type': 'image/jpeg',
            'content-length': String(file.size),
            'x-amz-checksum-sha256': Buffer.from(file.sha256, 'hex').toString('base64'),
            'if-none-match': '*',
          },
        })),
      };
    },
  );
  const client = {
    getBusinessContext: vi.fn(async () => {
      const context = { ownerId: login.ownerId };
      contexts.set(context, login.epoch);
      return context;
    }),
    assertBusinessContext: vi.fn((context: object) => {
      if (contexts.get(context) !== login.epoch)
        throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    }),
    businessSignal: vi.fn(() => new AbortController().signal),
    personaImageRequest,
    makeImage,
  };
  /** Makes every image one way; `AiWork` has its own tests. */
  const work = { via: 'api', parts: [] as unknown[], abort: new AbortController() };
  const start = async <T>(_kind: string, _name: string, action: (job: AiJob) => Promise<T>) => {
    work.abort = new AbortController();
    return action({
      signal: work.abort.signal,
      make: (ways, part) => {
        work.parts.push(part);
        return work.via === 'api' ? ways.api() : ways.subscription({} as CodexExecution);
      },
    });
  };
  const toJpeg = vi.fn((source: string, destination: string) => copyFile(source, destination));
  const cropImage = vi.fn((source: string, destination: string) => copyFile(source, destination));
  const pickPhoto = vi.fn<() => Promise<string | null>>(async () => null);
  const saveAs = vi.fn<(fileName: string) => Promise<string | null>>(async () => null);
  const upload = vi.fn<typeof uploadPublicationFile>(async () => {});
  const views: ImageStudioView[] = [];
  const download = vi.fn<typeof fetch>(async () => new Response('saved photo'));
  const clock = { now: new Date(2026, 11, 7, 9, 5, 3) };
  /** The computer's trash. */
  const bin = join(userData, 'bin');
  await mkdir(bin);
  const trash = vi.fn((path: string) => rename(path, join(bin, basename(path))));
  const studio = new ImageStudio({
    client: client as unknown as ServiceApiClient,
    userData,
    service: 'https://admin.example.test',
    work: { start, cancel: () => work.abort.abort() },
    subscription: { make: subscribe },
    toJpeg,
    cropImage,
    pickPhoto,
    saveAs,
    trash,
    personaName: async () => '워킹맘 지은',
    now: () => clock.now,
    onChange: (view) => views.push(view),
    upload,
    fetch: download,
  });
  const folder = (ownerId = 'employee-a', name = personaId) =>
    join(
      userData,
      'image-studio',
      DailyMediaLibrary.partition({ service: 'https://admin.example.test', ownerId }),
      name,
    );
  const files = async (ownerId?: string, name?: string) =>
    (await readdir(folder(ownerId, name)).catch(() => [])).filter((file) =>
      /\.(jpg|png)$/.test(file),
    );
  const peopleFiles = (ownerId?: string) => files(ownerId, 'people');
  const view = async (id = personaId) => (await studio.studio({ personaId: id })).studio!;
  return {
    studio,
    work,
    plan,
    photos,
    subscribe,
    clock,
    login,
    client,
    makeImage,
    personaImageRequest,
    saved,
    toJpeg,
    cropImage,
    pickPhoto,
    saveAs,
    trash,
    bin,
    upload,
    views,
    userData,
    download,
    folder,
    files,
    peopleFiles,
    view,
  };
}
/** The body and the operation of one call for an image. */
const sent = (call: Parameters<ServiceApiClient['makeImage']>) => [call[1], call[3]];
const base64 = (text: string) => Buffer.from(text).toString('base64');
const hold = () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
};

describe('people', () => {
  it('makes a person from the filled items, then the side and the face from its front', async () => {
    const t = await setup();
    const items = { age: ' 32세 ', hairColor: '  ' };
    expect(await t.studio.makePersonCandidate({ personaId, items })).toEqual({
      status: 'ok',
      problem: null,
    });
    const candidateId = (await t.view()).people[0].id;
    await t.studio.makePersonViews({ personaId, candidateId });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-candidates', { items: { gender: '여성', age: '32세' } }],
      ['person-views', { view: 'side', front: base64('image 1') }],
      ['person-views', { view: 'face', front: base64('image 1') }],
    ]);
    // Two in one work, each told by its place.
    expect(t.work.parts).toEqual([undefined, '1/2', '2/2']);
    const { people } = await t.view();
    expect(people[0].views.side).toMatch(/^threads-daily:\/\/file\/[a-f0-9]{32}$/);
    expect(people[0].views.face).not.toBeNull();
    const shown = await t.studio.respond(new Request(people[0].url));
    expect(await shown!.text()).toBe('image 1');
  });

  it('makes only the angle that is missing after one failed', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const candidateId = (await t.view()).people[0].id;
    t.makeImage.mockResolvedValueOnce(Buffer.from('side'));
    t.makeImage.mockRejectedValueOnce(new ServiceApiError('거절', 'IMAGE_REFUSED', 422));
    expect(await t.studio.makePersonViews({ personaId, candidateId })).toMatchObject({
      status: 'error',
      problem: { code: 'IMAGE_REFUSED' },
    });
    expect((await t.view()).people[0].views).toMatchObject({ face: null });
    t.makeImage.mockClear();
    await t.studio.makePersonViews({ personaId, candidateId });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-views', { view: 'face', front: base64('image 1') }],
    ]);
  });

  it('draws an angle again from the front photo alone and drops the old one', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const candidateId = (await t.view()).people[0].id;
    await t.studio.makePersonViews({ personaId, candidateId });
    t.makeImage.mockClear();
    await t.studio.remakePersonView({ personaId, candidateId, view: 'side' });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-views', { view: 'side', front: base64('image 1') }],
    ]);
    expect(await t.peopleFiles()).toHaveLength(3);
  });

  it('deletes a candidate with its angles, but not while another persona saves it', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const [first, second] = (await t.view()).people.map((person) => person.id);
    const other = randomUUID();
    const remove = (candidateId: string) =>
      t.studio.deletePersonCandidate({ personaId: other, candidateId });
    expect(await remove(second)).toMatchObject({ status: 'ok' });
    await t.studio.makePersonViews({ personaId, candidateId: first });
    expect((await t.view()).people.map((person) => person.id)).toEqual([first]);
    expect(await t.peopleFiles()).toHaveLength(3);
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const third = (await t.view()).people[1].id;
    const save = hold();
    t.upload.mockImplementationOnce(async () => {
      await save.wait;
      throw new ServiceApiError('실패', 'PUBLICATION_UPLOAD_FAILED', 400);
    });
    const saving = t.studio.savePerson({ personaId, candidateId: first });
    await vi.waitFor(() => expect(t.upload).toHaveBeenCalled());
    expect(await remove(first)).toMatchObject({ problem: { code: 'image_busy' } });
    expect(await remove(third)).toMatchObject({ status: 'ok' });
    save.release();
    await saving;
    expect(await remove(first)).toMatchObject({ status: 'ok' });
    expect((await t.view()).people).toEqual([]);
    expect(await t.peopleFiles()).toEqual([]);
  });

  it('saves the three photos and takes only that candidate off the list; a repeated save sends the same', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({
      personaId,
      items: { gender: '여성', age: '32세' },
    });
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const candidateId = (await t.view()).people[0].id;
    expect(await t.studio.savePerson({ personaId, candidateId })).toMatchObject({
      problem: { code: 'image_views' },
    });
    await t.studio.makePersonViews({ personaId, candidateId });
    t.upload.mockRejectedValueOnce(new ServiceApiError('실패', 'PUBLICATION_UPLOAD_FAILED', 400));
    expect(await t.studio.savePerson({ personaId, candidateId })).toMatchObject({
      problem: { code: 'image_upload' },
    });
    const first = t.personaImageRequest.mock.lastCall!;
    expect(await t.studio.savePerson({ personaId, candidateId })).toMatchObject({ status: 'ok' });
    const [uploads, person] = t.personaImageRequest.mock.calls.slice(-2);
    expect(uploads[3]).toEqual(first[3]);
    const { files } = uploads[3] as { files: object[] };
    expect(person.slice(1)).toEqual([
      'person',
      personaId,
      {
        description: '성별: 여성\n나이: 32세',
        images: ['front', 'side', 'face'].map((role, index) => ({ role, ...files[index] })),
      },
    ]);
    const ids = async (of = personaId) => (await t.view(of)).people.map(({ id }) => id);
    const [second] = await ids();
    expect(await ids(randomUUID())).toEqual([second]);
    // The persona takes the other one: the first is a candidate again, with its angles.
    await t.studio.makePersonViews({ personaId, candidateId: second });
    expect(await t.studio.savePerson({ personaId, candidateId: second })).toMatchObject({
      status: 'ok',
    });
    expect(await ids()).toEqual([candidateId]);
    expect(await t.peopleFiles()).toHaveLength(6);
    // Another persona can take it.
    const other = randomUUID();
    expect(await t.studio.savePerson({ personaId: other, candidateId })).toMatchObject({
      status: 'ok',
    });
    expect(t.personaImageRequest.mock.lastCall!.slice(1)).toEqual(['person', other, person[3]]);
    expect(await ids()).toEqual([]);
    await t.studio.remove({ service: 'https://admin.example.test', ownerId: 'employee-a' }, other);
    expect(await ids()).toEqual([candidateId]);
  });

  it('holds up only the deletion of the persona one is made for', async () => {
    const t = await setup();
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('person');
    });
    const making = t.studio.makePersonCandidate({ personaId, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalled());
    const busy = () => [t.studio.active, t.studio.busy(personaId), t.studio.busy(randomUUID())];
    expect(busy()).toEqual([true, true, false]);
    release();
    await making;
    expect(busy()).toEqual([false, false, false]);
  });
});

describe('an image ChatGPT makes', () => {
  const ask = { personaId, shot: 'air', ground: '', items: {} };
  const scope = { service: 'https://admin.example.test', ownerId: 'employee-a' };

  it('hands over the words of the server and the photos in its order', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const candidateId = (await t.view()).people[0].id;
    t.work.via = 'subscription';
    t.plan.images = [{ url: s3('front.jpg') }, { field: 'front' }];
    expect(await t.studio.remakePersonView({ personaId, candidateId, view: 'side' })).toMatchObject(
      { status: 'ok' },
    );
    expect(t.personaImageRequest.mock.lastCall!.slice(1, 4)).toEqual([
      'plan',
      personaId,
      { operation: 'person-views', input: { view: 'side', front: true } },
    ]);
    expect(t.subscribe.mock.lastCall![1]).toMatchObject({
      prompt: ' As worded. ',
      width: 1008,
      height: 1792,
    });
    expect(t.photos).toEqual([['saved photo', 'image 1']]);
    expect(t.makeImage).toHaveBeenCalledTimes(1);
    // What is saved on the server is kept as JPEG.
    expect((await t.peopleFiles()).map((name) => name.slice(-4))).toEqual(['.jpg', '.jpg']);
    for (const images of [[{ url: 'https://example.com/a.jpg' }], [{ field: 'photo' }], [{}]]) {
      t.plan.images = images;
      expect(await t.studio.makeImage(ask)).toMatchObject({
        problem: { code: 'INVALID_RESPONSE' },
      });
    }
    t.plan.images = [{ url: s3('front.jpg') }];
    t.download.mockRejectedValueOnce(new Error('offline'));
    expect(await t.studio.makeImage(ask)).toMatchObject({ problem: { code: 'image_photos' } });
    expect(t.subscribe).toHaveBeenCalledTimes(1);
  });

  it('crops generated post images into JPEGs, deletes the originals, and leaves candidates untouched', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    await t.studio.makePlaceCandidate({ personaId, items: {} });
    expect(t.cropImage).not.toHaveBeenCalled();

    t.cropImage.mockImplementation(async (source, destination) => {
      const original = await readFile(source, 'utf8');
      await writeFile(destination, `cropped:${original}`);
    });
    t.work.via = 'subscription';
    expect((await t.studio.makeImage(ask)).problem).toBeNull();
    t.work.via = 'api';
    expect((await t.studio.makeImage(ask)).problem).toBeNull();
    const [fromCodex, fromApi] = (await t.view()).images;
    expect((await t.files()).sort()).toEqual([`${fromCodex.id}.jpg`, `${fromApi.id}.jpg`].sort());
    expect(t.cropImage).toHaveBeenCalledTimes(2);
    expect(t.cropImage.mock.calls[0]![0]).toMatch(/\.png$/);
    expect(t.cropImage.mock.calls[0]![1]).toBe(join(t.folder(), `${fromCodex.id}.jpg`));
    expect(t.cropImage.mock.calls[1]![0]).toMatch(/\.jpg$/);
    expect(t.cropImage.mock.calls[1]![1]).toBe(join(t.folder(), `${fromApi.id}.jpg`));

    const files = await t.studio.chosen(scope, personaId, [fromCodex.id], new Set());
    expect(files).toEqual([
      { path: join(t.folder(), `${fromCodex.id}.jpg`), name: '이미지 1.jpg' },
    ]);
    const created: string[] = [];
    const tools = { imageSize: async () => ({ width: 939, height: 1670 }), webpToPng: vi.fn() };
    const staged = await stageDailyFile(
      files[0].path,
      t.userData,
      tools,
      new AbortController().signal,
      created,
      files[0].name,
    );
    expect([staged.ext, await readFile(created[0], 'utf8')]).toEqual(['jpg', 'cropped:made 1']);
    expect((await t.studio.respond(new Request(fromCodex.url)))!.headers.get('content-type')).toBe(
      'image/jpeg',
    );
    expect((await t.studio.respond(new Request(fromApi.url)))!.headers.get('content-type')).toBe(
      'image/jpeg',
    );
    expect(await (await t.studio.respond(new Request(fromApi.url)))!.text()).toBe(
      'cropped:image 3',
    );
    expect(t.toJpeg).not.toHaveBeenCalled();

    // Pose changes also crop the generated image into JPEG and drop the uncropped original.
    expect((await t.studio.changePose({ personaId, imageId: fromCodex.id })).problem).toBeNull();
    const posed = (await t.view()).images[2]!;
    expect((await t.files()).sort()).toEqual(
      [`${fromCodex.id}.jpg`, `${fromApi.id}.jpg`, `${posed.id}.jpg`].sort(),
    );
    expect(await (await t.studio.respond(new Request(posed.url)))!.text()).toBe('cropped:image 4');

    // A failed crop keeps and shows the original image, drops any partial output, and warns staff.
    t.work.via = 'subscription';
    t.cropImage.mockImplementationOnce(async (_source, destination) => {
      await writeFile(destination, 'partial');
      throw new ViewError('crop_failed', '크롭 실패');
    });
    expect(await t.studio.makeImage(ask)).toEqual({
      status: 'ok',
      problem: null,
      warning: '이미지 후처리에 실패했습니다. 개발팀에 문의해 주세요.',
    });
    const fallbackCodex = (await t.view()).images[3]!;
    expect(await t.files()).toHaveLength(4);
    expect(await t.files()).toContain(`${fallbackCodex.id}.png`);
    const codexResponse = (await t.studio.respond(new Request(fallbackCodex.url)))!;
    expect(codexResponse.headers.get('content-type')).toBe('image/png');
    expect(await codexResponse.text()).toBe('made 2');

    // Pose change also keeps the original and warns when post-processing fails.
    t.work.via = 'api';
    t.cropImage.mockRejectedValueOnce(new ViewError('crop_failed', '크롭 실패'));
    expect(await t.studio.changePose({ personaId, imageId: fromCodex.id })).toEqual({
      status: 'ok',
      problem: null,
      warning: '이미지 후처리에 실패했습니다. 개발팀에 문의해 주세요.',
    });
    const fallbackPose = (await t.view()).images[4]!;
    expect(await t.files()).toHaveLength(5);
    expect(await (await t.studio.respond(new Request(fallbackPose.url)))!.text()).toBe('image 5');
  });

  it('crops a real PNG by 1px on each edge into a clean JPEG via the bundled Pillow worker and drops the original', async () => {
    const t = await setup();
    const chunk = (type: string, data: Buffer) => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(data.length, 0);
      head.write(type, 4, 'ascii');
      const tail = Buffer.alloc(4);
      tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
      return Buffer.concat([head, data, tail]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(12, 0);
    ihdr.writeUInt32BE(16, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const row = Buffer.alloc(1 + 12 * 3, 20);
    row[0] = 0;
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('caBX', Buffer.from('c2pa-manifest')),
      chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 16 }, () => row)))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const jpegSize = (bytes: Buffer) => {
      for (let i = 2; i < bytes.length - 8;) {
        const marker = bytes[i + 1]!;
        const length = bytes.readUInt16BE(i + 2);
        if (marker === 0xc0 || marker === 0xc2)
          return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)];
        i += 2 + length;
      }
      return null;
    };
    t.work.via = 'subscription';
    t.subscribe.mockResolvedValueOnce({ bytes: png, ext: 'png' });
    t.cropImage.mockImplementationOnce(launchCropGeneratedImage(process.cwd()));
    expect((await t.studio.makeImage(ask)).problem).toBeNull();
    const [{ id, url }] = (await t.view()).images;
    expect(await t.files()).toEqual([`${id}.jpg`]);
    const response = (await t.studio.respond(new Request(url)))!;
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    const out = Buffer.from(await response.arrayBuffer());
    expect(out.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(jpegSize(out)).toEqual([10, 14]);
    expect(out.includes(Buffer.from('caBX'))).toBe(false);
  });
});

describe('places', () => {
  const ids = async (t: Awaited<ReturnType<typeof setup>>, of = personaId) =>
    (await t.view(of)).places.map(({ id }) => id);
  const placeFiles = (t: Awaited<ReturnType<typeof setup>>) => t.files(undefined, 'places');
  const other = randomUUID();

  it('keeps what a candidate was made with, and a save takes only that one off the list', async () => {
    const t = await setup();
    const items = { place: ' 안방 문 앞 ', wall: '흰 벽', floor: '' };
    await t.studio.makePlaceCandidate({ personaId, items });
    await t.studio.makePlaceCandidate({ personaId, items: {} });
    const [{ id: candidateId, description }, second] = (await t.view()).places;
    expect([description, second.description]).toEqual(['장소: 안방 문 앞\n벽: 흰 벽', '']);
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['place-candidates', { items: { place: '안방 문 앞', wall: '흰 벽' } }],
      ['place-candidates', { items: {} }],
    ]);
    expect(await t.studio.savePlace({ personaId, name: ' ', candidateId })).toMatchObject({
      problem: { code: 'image_input' },
    });
    await t.studio.savePlace({ personaId, name: ' 안방 ', candidateId });
    const body = t.personaImageRequest.mock.lastCall!;
    expect(body[3]).toMatchObject({ name: '안방', image: { size: 7 } });
    expect(body[4]!.replaceAll('-', '')).toBe(candidateId);
    expect(await ids(t)).toEqual([second.id]);
    expect(await placeFiles(t)).toEqual([`${second.id}.jpg`]);
  });

  it('shows the same candidates to every persona and saves one while another is made', async () => {
    const t = await setup();
    await t.studio.makePlaceCandidate({ personaId, items: {} });
    const [candidateId] = await ids(t);
    expect(await ids(t, other)).toEqual([candidateId]);
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('image');
    });
    const making = t.studio.makePlaceCandidate({ personaId, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(2));
    const name = '안방';
    expect(await t.studio.savePlace({ personaId: other, name, candidateId })).toMatchObject({
      status: 'ok',
    });
    release();
    expect(await making).toMatchObject({ status: 'ok' });
    const left = await ids(t);
    expect([left.length, left.includes(candidateId)]).toEqual([1, false]);
    await t.studio.remove({ service: 'https://admin.example.test', ownerId: 'employee-a' }, other);
    expect([await ids(t), await placeFiles(t)]).toEqual([left, [`${left[0]}.jpg`]]);
  });

  it('deletes a candidate, but not while it is saved', async () => {
    const t = await setup();
    await t.studio.makePlaceCandidate({ personaId, items: {} });
    const [candidateId] = await ids(t);
    const remove = () => t.studio.deletePlaceCandidate({ personaId, candidateId });
    const save = hold();
    t.upload.mockImplementationOnce(async () => {
      await save.wait;
      throw new ServiceApiError('실패', 'PUBLICATION_UPLOAD_FAILED', 400);
    });
    const saving = t.studio.savePlace({ personaId, name: '안방', candidateId });
    await vi.waitFor(() => expect(t.upload).toHaveBeenCalled());
    expect(await remove()).toMatchObject({ problem: { code: 'image_busy' } });
    save.release();
    expect(await saving).toMatchObject({ problem: { code: 'image_upload' } });
    expect(await placeFiles(t)).toHaveLength(1);
    expect(await remove()).toMatchObject({ status: 'ok' });
    expect([await ids(t), await placeFiles(t)]).toEqual([[], []]);
  });
});

describe('work under way', () => {
  it('keeps an image whose connection check failed while it was made', async () => {
    const t = await setup();
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('late image');
    });
    const making = t.studio.makePersonCandidate({ personaId, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalled());
    t.login.epoch += 1;
    release();
    expect(await making).toMatchObject({ status: 'ok' });
    expect((await t.view()).people).toHaveLength(1);
    // The angles ask for the login again, so the old one does not stop them.
    const candidateId = (await t.view()).people[0].id;
    t.makeImage.mockImplementationOnce(async () => {
      t.login.epoch += 1;
      return Buffer.from('face');
    });
    expect(await t.studio.makePersonViews({ personaId, candidateId })).toMatchObject({
      status: 'ok',
    });
  });

  it('keeps an image for the employee who asked when someone else signed in, and shows it to no one else', async () => {
    const t = await setup();
    t.saved.personas = [
      { personaId, person: null, places: [{ id: placeId, name: '거실', url: s3('place.jpg') }] },
    ];
    const listed = (await t.studio.list()).personas![0].places[0].url;
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('image');
    });
    const making = t.studio.makePersonCandidate({ personaId, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalled());
    Object.assign(t.login, { ownerId: 'employee-b', epoch: 1 });
    t.studio.owner('employee-b');
    t.views.length = 0;
    release();
    await making;
    expect(await t.studio.respond(new Request(listed))).toBeNull();
    expect((await t.view()).people).toEqual([]);
    expect(t.views).toEqual([]);
    expect((await t.peopleFiles('employee-a')).length).toBe(1);
    expect(await t.peopleFiles('employee-b')).toEqual([]);
  });

  it('stops what is being made when the app closes', async () => {
    const t = await setup();
    t.makeImage.mockImplementationOnce(
      (_context, _operation, _persona, _body, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () =>
            reject(new ServiceApiError('멈췄습니다.', 'IMAGE_CANCELLED', 499)),
          );
        }),
    );
    const making = t.studio.makePersonCandidate({ personaId, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalled());
    await t.studio.cancelAndWait();
    expect(await making).toMatchObject({ problem: { code: 'IMAGE_CANCELLED' } });
    expect(t.studio.active).toBe(false);
  });

  it('deletes the folder of a removed persona and keeps the people and places', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    await t.studio.makePlaceCandidate({ personaId, items: {} });
    await t.studio.makeImage({ personaId, shot: 'air', ground: '', items: {} });
    expect(await t.files()).toHaveLength(1);
    await t.studio.remove(
      { service: 'https://admin.example.test', ownerId: 'employee-a' },
      personaId,
    );
    expect(await t.files()).toEqual([]);
    const { people, places } = await t.view(randomUUID());
    for (const [index, { url }] of [...people, ...places].entries())
      expect(await (await t.studio.respond(new Request(url)))!.text()).toBe(`image ${index + 1}`);
    expect([people.length, places.length]).toEqual([1, 1]);
  });
});

describe('what the server keeps', () => {
  const person = (version: number) => ({
    version,
    description: '나이: 32세',
    images: ['face', 'front', 'side'].map((role) => ({ role, url: s3(`${role}.jpg`) })),
  });

  it('reads a saved photo once, and asks for a new address when the old one ended', async () => {
    const t = await setup();
    t.saved.personas = [{ personaId, person: person(1), places: [] }];
    const side = async () => {
      const { photos } = (await t.studio.list()).personas![0].person!;
      expect(photos.map((photo): PersonRole => photo.role)).toEqual(['front', 'side', 'face']);
      return photos[1].url;
    };
    const first = await side();
    t.download.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await (await t.studio.respond(new Request(first)))!.text()).toBe('saved photo');
    expect(t.personaImageRequest).toHaveBeenCalledTimes(2);
    await t.studio.respond(new Request(first));
    expect(t.download).toHaveBeenCalledTimes(2);
    expect(await side()).toBe(first);
    t.saved.personas = [{ personaId, person: person(2), places: [] }];
    expect(await side()).not.toBe(first);
  });

  it('reads how the saved person was described, and refuses one it cannot read', async () => {
    const t = await setup();
    t.saved.personas = [{ personaId, person: person(1), places: [] }];
    expect((await t.studio.list()).personas![0].person!.description).toBe('나이: 32세');
    for (const wrong of [{ description: undefined }, { images: person(1).images.slice(1) }]) {
      t.saved.personas = [{ personaId, person: { ...person(1), ...wrong }, places: [] }];
      expect((await t.studio.list()).problem?.code).toBe('INVALID_RESPONSE');
    }
  });

  it('tells a list that could not be read from one without a person', async () => {
    const t = await setup();
    t.saved.personas = [{ personaId, person: null, places: [] }];
    expect((await t.studio.list()).personas).toEqual([{ personaId, person: null, places: [] }]);
    t.saved.personas = [
      {
        personaId,
        person: null,
        places: [{ id: placeId, name: '집', url: 'https://example.com/a.jpg' }],
      },
    ];
    expect(await t.studio.list()).toMatchObject({
      status: 'error',
      personas: null,
      problem: { code: 'INVALID_RESPONSE' },
    });
  });
});

it('refuses malformed input before anything is sent', async () => {
  const t = await setup();
  const items = {};
  for (const call of [
    t.studio.studio({ personaId: '../other' }),
    t.studio.makePersonCandidate({ personaId, items, ownerId: 'employee-b' }),
    t.studio.makePersonCandidate({ personaId, items: { outfit: '원피스' } }),
    t.studio.makePersonCandidate({ personaId, via: 'api', items }),
    t.studio.makePersonCandidate({ personaId, items: { gender: 'a'.repeat(201) } }),
    t.studio.makePlaceCandidate({ personaId, items: { place: '거실\n주방' } }),
    t.studio.remakePersonView({ personaId, candidateId: 'x', view: 'front' }),
    t.studio.savePlace({ personaId, name: '현관', candidateId: 'x', path: '/etc/passwd' }),
    t.studio.renamePlace({ personaId, placeId, name: '가'.repeat(41) }),
    t.studio.deletePlace({ personaId, placeId: '../person' }),
    t.studio.makePersonCandidate({ personaId, photo: true }),
    t.studio.deleteImage({ personaId, imageId: 'x', path: '/etc/passwd' }),
    t.studio.downloadImage({ personaId, imageId: 'x', path: '/etc/passwd' }),
    t.studio.changePose({ personaId, imageId: 'x', pose: '' }),
    t.studio.pickOutfit({ personaId, path: '/etc/passwd' }),
  ])
    expect(await call).toMatchObject({ status: 'error', problem: { code: 'image_input' } });
  expect(t.makeImage).not.toHaveBeenCalled();
  expect(t.personaImageRequest).not.toHaveBeenCalled();
});

describe('images for posts', () => {
  const ask = {
    personaId,
    shot: 'full',
    place: { text: ' 커피숍 밖 테라스 ' },
    hide: 'none',
    hideText: '',
  };
  const above = { personaId, shot: 'air', ground: ' 보도블록 ' };
  const scope = { service: 'https://admin.example.test', ownerId: 'employee-a' };

  it('sends the place and how the face is hidden, or the ground, and the filled items', async () => {
    const t = await setup();
    const items = { outfit: '베이지 니트', nails: '' };
    const inputs = [
      { ...ask, items },
      { ...ask, place: { id: placeId }, hide: 'own', hideText: ' 꽃다발로 가림 ', items: {} },
      { ...ask, place: { text: '' }, hide: 'own', items: { outfit: '검은 코트' } },
      { ...ask, hide: 'phone', hideText: '남은 글', items },
      { ...above, items },
      { ...above, ground: ' ', items: {} },
    ];
    for (const input of inputs) expect((await t.studio.makeImage(input)).problem).toBeNull();
    const full = { shot: 'full', place: { text: '커피숍 밖 테라스' } };
    const knit = { outfit: '베이지 니트' };
    expect(t.makeImage.mock.calls.map(sent)).toEqual(
      [
        { ...full, hide: 'none', items: knit },
        { ...full, place: { id: placeId }, hide: 'own', hideText: '꽃다발로 가림', items: {} },
        { ...full, place: { text: '' }, hide: 'own', items: { outfit: '검은 코트' } },
        { ...full, hide: 'phone', items: knit },
        { shot: 'air', ground: '보도블록', items: knit },
        { shot: 'air', ground: '', items: {} },
      ].map((body) => ['images', body]),
    );
    expect((await t.view()).images).toHaveLength(6);
    for (const wrong of [
      { ...ask, items, hide: 'toString' },
      { ...ask, items, place: { id: 'somewhere' } },
      { ...ask, items, place: { id: placeId, text: '' } },
      { ...ask, items: { gender: '여성' } },
      { ...ask, items, shot: 'side' },
      { ...ask, items, shot: 'air' },
      { ...above, items, shot: 'full' },
      { ...above, items, ground: undefined },
    ])
      expect((await t.studio.makeImage(wrong)).problem?.code).toBe('image_input');
    expect(t.makeImage).toHaveBeenCalledTimes(6);
  });

  it('keeps how an image was taken and its filled items, with the name its place had', async () => {
    const t = await setup();
    const places = [{ id: placeId, name: '안방 문 앞', url: s3('place.jpg') }];
    t.saved.personas = [{ personaId, person: null, places }];
    await t.studio.list();
    const items = { pose: '손을 흔듦', outfit: ' 니트 ', nails: '' };
    const saved = { ...ask, place: { id: placeId }, hide: 'own', hideText: '꽃다발' };
    for (const input of [saved, { ...ask, place: { text: '' }, hide: 'own' }, ask, above])
      expect((await t.studio.makeImage({ ...input, items })).problem).toBeNull();
    places[0].name = '거실';
    await t.studio.list();
    expect((await t.view()).images.map((image) => image.description.split('\n'))).toEqual(
      [
        ['찍는 방식: 전신샷', '장소: 안방 문 앞', '얼굴 가리기: 직접 입력 (꽃다발)'],
        ['찍는 방식: 전신샷', '얼굴 가리기: 직접 입력'],
        ['찍는 방식: 전신샷', '장소: 커피숍 밖 테라스', '얼굴 가리기: 가리지 않기'],
        ['찍는 방식: 항공샷', '바닥: 보도블록'],
      ].map((taken) => [...taken, '의상: 니트', '포즈: 손을 흔듦']),
    );
  });

  it('changes the pose of an image either way, from its photo alone', async () => {
    const t = await setup();
    const items = { outfit: '니트', pose: '손을 흔듦' };
    await t.studio.makeImage({ ...above, items });
    await t.studio.makeImage({ ...above, items: {} });
    const [first, second] = (await t.view()).images;
    const pose = () => t.studio.changePose({ personaId, imageId: first.id });
    t.makeImage.mockClear();
    expect((await pose()).problem).toBeNull();
    expect(t.makeImage.mock.calls.map(sent)).toEqual([['images', { photo: base64('image 1') }]]);
    t.work.via = 'subscription';
    t.plan.images = [{ url: s3('front.jpg') }, { field: 'photo' }];
    // The image may go to the trash while the new one is made.
    const { wait, release } = hold();
    const make = t.subscribe.getMockImplementation()!;
    t.subscribe.mockImplementationOnce(async (...args) => {
      await wait;
      return make(...args);
    });
    const posing = pose();
    await vi.waitFor(() => expect(t.subscribe).toHaveBeenCalled());
    expect(t.personaImageRequest.mock.lastCall!.slice(1, 4)).toEqual([
      'plan',
      personaId,
      { operation: 'images', input: { photo: true } },
    ]);
    const before = (await t.view()).images;
    expect(before).toMatchObject([first, second, {}]);
    await t.studio.deleteImage({ personaId, imageId: first.id });
    release();
    expect((await posing).problem).toBeNull();
    expect(t.photos).toEqual([['saved photo', 'image 1']]);
    const { images } = await t.view();
    expect(images.slice(0, 2)).toEqual(before.slice(1));
    expect(images.slice(1).map((image) => image.description)).toEqual(
      Array(2).fill('찍는 방식: 항공샷\n바닥: 보도블록\n의상: 니트'),
    );
    expect(await t.files()).toHaveLength(3);
    expect((await pose()).problem?.code).toBe('image_gone');
    expect(t.subscribe).toHaveBeenCalledTimes(1);
  });

  it('copies an attached outfit, and deletes the copy once another or none is attached', async () => {
    const t = await setup();
    const source = join(t.userData, '쇼핑몰.webp');
    const attach = async (content: string) => {
      await writeFile(source, content);
      t.pickPhoto.mockResolvedValueOnce(source);
      return (await t.studio.pickOutfit({ personaId })).outfit!;
    };
    const first = await attach('coat');
    expect(first).toEqual({ id: expect.any(String), url: `threads-daily://file/${first.id}` });
    expect(await (await t.studio.respond(new Request(first.url)))!.text()).toBe('coat');
    // No file chosen, or one that cannot be read: what was attached stays.
    expect(await t.studio.pickOutfit({ personaId })).toMatchObject({ status: 'ok', outfit: null });
    t.toJpeg.mockRejectedValueOnce(new ViewError('photo_invalid', '열 수 없는 사진입니다.'));
    t.pickPhoto.mockResolvedValueOnce(source);
    expect(await t.studio.pickOutfit({ personaId })).toMatchObject({
      outfit: null,
      problem: { code: 'photo_invalid' },
    });
    // Neither the other windows nor this one with the photo still attached delete it.
    await t.view();
    await t.studio.studio({ personaId, outfitId: first.id });
    expect(await t.files()).toEqual([`${first.id}.jpg`]);
    const second = await attach('dress');
    expect(await t.files()).toEqual([`${second.id}.jpg`]);
    expect(await t.studio.respond(new Request(first.url))).toBeNull();
    // Reset, or left over from a board that was closed.
    expect(await t.studio.studio({ personaId, outfitId: null })).toMatchObject({ status: 'ok' });
    expect(await t.files()).toEqual([]);
    expect(await readFile(source, 'utf8')).toBe('dress');
    await attach('coat');
    await t.studio.remove(scope, personaId);
    expect(await t.files()).toEqual([]);
  });

  it('makes images with the attached outfit and the text below it either way', async () => {
    const t = await setup();
    const source = join(t.userData, 'coat.png');
    await writeFile(source, 'coat');
    t.pickPhoto.mockResolvedValueOnce(source);
    const { id: outfitId } = (await t.studio.pickOutfit({ personaId })).outfit!;
    const items = { extra: '검은색 미니스커트' };
    expect((await t.studio.makeImage({ ...ask, items, outfitId })).problem).toBeNull();
    const full = { shot: 'full', place: { text: '커피숍 밖 테라스' }, hide: 'none' };
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['images', { ...full, items, outfit: base64('coat') }],
    ]);
    t.work.via = 'subscription';
    t.plan.images = [{ url: s3('front.jpg') }, { field: 'outfit' }];
    const empty = { items: { extra: '' }, outfitId };
    expect((await t.studio.makeImage({ ...above, ...empty })).problem).toBeNull();
    expect(t.personaImageRequest.mock.lastCall![3]).toEqual({
      operation: 'images',
      input: { shot: 'air', ground: '보도블록', items: {}, outfit: true },
    });
    expect(t.photos).toEqual([['saved photo', 'coat']]);
    expect((await t.view()).images.map((image) => image.description)).toEqual([
      '찍는 방식: 전신샷\n장소: 커피숍 밖 테라스\n얼굴 가리기: 가리지 않기\n의상: 첨부한 이미지\n그 밖에: 검은색 미니스커트',
      '찍는 방식: 항공샷\n바닥: 보도블록\n의상: 첨부한 이미지',
    ]);
    // The copy stays for the next image.
    expect(await t.files()).toContain(`${outfitId}.jpg`);
    await t.studio.studio({ personaId, outfitId: null });
    expect((await t.studio.makeImage({ ...above, items, outfitId })).problem?.code).toBe(
      'image_gone',
    );
    expect(t.subscribe).toHaveBeenCalledTimes(1);
  });

  it('keeps the images of a draft, refused while a post has them', async () => {
    const t = await setup();
    for (let count = 0; count < 3; count += 1) await t.studio.makeImage({ ...ask, items: {} });
    const [first, second, third] = (await t.view()).images.map((image) => image.id);
    const chosen = (ids: string[], ...attached: string[]) =>
      t.studio.chosen(scope, personaId, ids, new Set(attached));
    expect(await chosen([third, first])).toEqual([
      { path: join(t.folder(), `${third}.jpg`), name: '이미지 1.jpg' },
      { path: join(t.folder(), `${first}.jpg`), name: '이미지 2.jpg' },
    ]);
    const copies = new Map([
      [third, 'copy-3'],
      [first, 'copy-1'],
    ]);
    await t.studio.attach(scope, personaId, copies);
    expect((await t.view()).images).toMatchObject([
      { id: first, mediaId: 'copy-1' },
      { id: second },
      { id: third, mediaId: 'copy-3' },
    ]);
    await expect(chosen([second, first], 'copy-1')).rejects.toMatchObject({ code: 'image_used' });
    // Its attachment left the post, and the one that stayed is not asked for.
    expect(await chosen([first, second], 'copy-3')).toHaveLength(2);
    await expect(chosen(['gone'])).rejects.toMatchObject({ code: 'image_gone' });
  });

  it('moves the images of a sent post to the trash, each under a name of its own', async () => {
    const t = await setup();
    for (let count = 0; count < 3; count += 1) await t.studio.makeImage({ ...ask, items: {} });
    const [first, second, third] = (await t.view()).images.map((image) => image.id);
    const copies = new Map([
      [first, 'copy-1'],
      [second, 'copy-2'],
    ]);
    await t.studio.attach(scope, personaId, copies);
    await t.studio.trashSent(scope, personaId, ['copy-1', 'copy-2', 'from-elsewhere']);
    expect((await t.view()).images.map((image) => image.id)).toEqual([third]);
    expect(await t.files()).toEqual([`${third}.jpg`]);
    await t.studio.deleteImage({ personaId, imageId: third });
    const names = ['', '_2', '_3'].map((end) => `워킹맘 지은_20261207_090503${end}.jpg`);
    expect((await readdir(t.bin)).map((name) => name.normalize()).sort()).toEqual(names.sort());
    // A persona without images gets no folder for a sent post.
    const other = randomUUID();
    await t.studio.trashSent(scope, other, ['copy-1']);
    await expect(readdir(t.folder('employee-a', other))).rejects.toThrow();
  });

  it('keeps an image that could not go to the trash, under its own name', async () => {
    const t = await setup();
    for (let count = 0; count < 2; count += 1) await t.studio.makeImage({ ...ask, items: {} });
    const [first, second] = (await t.view()).images;
    await t.studio.attach(
      scope,
      personaId,
      new Map([
        [first.id, 'copy-1'],
        [second.id, 'copy-2'],
      ]),
    );
    t.trash.mockRejectedValueOnce(new Error('no trash'));
    await expect(t.studio.trashSent(scope, personaId, ['copy-1', 'copy-2'])).rejects.toThrow(
      ViewError,
    );
    expect((await t.view()).images).toEqual([{ ...first, mediaId: 'copy-1' }]);
    expect(await t.files()).toEqual([`${first.id}.jpg`]);
    expect(await (await t.studio.respond(new Request(first.url)))!.text()).toBe('image 1');
    t.trash.mockRejectedValueOnce(new Error('no trash'));
    const remove = () => t.studio.deleteImage({ personaId, imageId: first.id });
    expect((await remove()).problem?.code).toBe('image_trash');
    expect(await t.files()).toEqual([`${first.id}.jpg`]);
    // One whose file is gone already only leaves the list.
    await rm(join(t.folder(), `${first.id}.jpg`));
    expect((await remove()).problem).toBeNull();
    expect((await t.view()).images).toEqual([]);
  });

  it('saves a copy of an image where staff choose, and the image stays', async () => {
    const t = await setup();
    await t.studio.makeImage({ ...ask, items: {} });
    const before = (await t.view()).images;
    const download = (imageId = before[0]!.id) => t.studio.downloadImage({ personaId, imageId });
    expect(await download()).toEqual({ status: 'ok', problem: null, fileName: null });
    expect(t.saveAs).toHaveBeenCalledWith('워킹맘 지은_20261207_090503.jpg');
    const target = join(t.userData, '내 사진.jpg');
    t.saveAs.mockResolvedValueOnce(target);
    expect(await download()).toEqual({ status: 'ok', problem: null, fileName: '내 사진.jpg' });
    expect(await readFile(target, 'utf8')).toBe('image 1');
    t.saveAs.mockResolvedValueOnce(join(t.userData, 'no folder', 'a.jpg'));
    expect(await download()).toMatchObject({ problem: { code: 'image_download' }, fileName: null });
    expect((await download(randomUUID())).problem?.code).toBe('image_gone');
    expect((await t.view()).images).toEqual(before);
  });

  it('names a file as Windows takes it', () => {
    const name = (persona: string) => imageFileName(persona, new Date(2026, 11, 8, 14, 23, 1));
    for (const [persona, kept] of [
      ['워킹맘 지은', '워킹맘 지은'],
      ['a/b\\c:d*e?f"g<h>i|j\n', 'a_b_c_d_e_f_g_h_i_j'],
      [' .지은. . ', '지은'],
      ['con', '_con'],
      ['COM1.x', '_COM1.x'],
      ['console', 'console'],
      ['...', '이미지'],
      ['', '이미지'],
      ['가'.repeat(60), '가'.repeat(40)],
      [`a${'👩'.repeat(40)}`, `a${'👩'.repeat(19)}`],
    ])
      expect(name(persona)).toBe(`${kept}_20261208_142301`);
  });

  it('moves a deleted image to the trash, also while another one is made', async () => {
    const t = await setup();
    await t.studio.makeImage({ ...ask, items: {} });
    await t.studio.makeImage({ ...ask, items: {} });
    const [first, second] = (await t.view()).images;
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('third');
    });
    const making = t.studio.makeImage({ ...ask, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(3));
    expect((await t.studio.deleteImage({ personaId, imageId: first.id })).problem).toBeNull();
    expect((await t.view()).images).toEqual([second]);
    expect(await t.files()).toEqual([`${second.id}.jpg`]);
    expect(await t.studio.respond(new Request(first.url))).toBeNull();
    release();
    await making;
    expect((await t.view()).images).toHaveLength(2);
  });
});
