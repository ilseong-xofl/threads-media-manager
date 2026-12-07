import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageStudioView, PersonRole } from '../shared/persona-images';
import { ViewError } from './collection';
import { DailyMediaLibrary, stageDailyFile } from './daily-media';
import { ImageStudio, trashName } from './image-studio';
import type { uploadPublicationFile } from './publication-s3-upload';
import { ServiceApiError, type ServiceApiClient } from './service-api';
import { SubscriptionLimitError, type SubscriptionImages } from './subscription-image';

vi.mock('electron', () => ({ nativeImage: {} }));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const personaId = '0f8fad5b-d9cb-469f-a165-70867728950e';
const placeId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const s3 = (name: string) =>
  `https://test-bucket.s3.ap-northeast-2.amazonaws.com/${name}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=synthetic`;

const via = 'api' as const;

/** Starts with the API turned on, by an image ChatGPT could not make. */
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
  const subscribe = vi.fn<SubscriptionImages['make']>(async (_plan, read) => {
    photos.push((await read()).map(String));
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
  const toJpeg = vi.fn((source: string, destination: string) => copyFile(source, destination));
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
    subscription: { make: subscribe },
    toJpeg,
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
  subscribe.mockRejectedValueOnce(new ViewError('codex_login', '로그인'));
  await studio.makePlaceCandidate({ personaId, via: 'subscription', items: {} });
  await studio.studio({ personaId });
  personaImageRequest.mockClear();
  subscribe.mockClear();
  views.length = 0;
  return {
    studio,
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
    expect(await t.studio.makePersonCandidate({ personaId, via, items })).toEqual({
      status: 'ok',
      problem: null,
    });
    const candidateId = (await t.view()).people[0].id;
    await t.studio.makePersonViews({ personaId, via, candidateId });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-candidates', { items: { gender: '여성', age: '32세' } }],
      ['person-views', { view: 'side', front: base64('image 1') }],
      ['person-views', { view: 'face', front: base64('image 1') }],
    ]);
    const { people, jobs, running } = await t.view();
    expect(people[0].views.side).toMatch(/^threads-daily:\/\/file\/[a-f0-9]{32}$/);
    expect(people[0].views.face).not.toBeNull();
    expect([jobs, running]).toEqual([[], 0]);
    const shown = await t.studio.respond(new Request(people[0].url));
    expect(await shown!.text()).toBe('image 1');
  });

  it('makes only the angle that is missing after one failed', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    const candidateId = (await t.view()).people[0].id;
    t.makeImage.mockResolvedValueOnce(Buffer.from('side'));
    t.makeImage.mockRejectedValueOnce(new ServiceApiError('거절', 'IMAGE_REFUSED', 422));
    expect(await t.studio.makePersonViews({ personaId, via, candidateId })).toMatchObject({
      status: 'error',
      problem: { code: 'IMAGE_REFUSED' },
    });
    expect((await t.view()).people[0].views).toMatchObject({ face: null });
    t.makeImage.mockClear();
    await t.studio.makePersonViews({ personaId, via, candidateId });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-views', { view: 'face', front: base64('image 1') }],
    ]);
  });

  it('draws an angle again from the front photo alone and drops the old one', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    const candidateId = (await t.view()).people[0].id;
    await t.studio.makePersonViews({ personaId, via, candidateId });
    t.makeImage.mockClear();
    await t.studio.remakePersonView({ personaId, via, candidateId, view: 'side' });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-views', { view: 'side', front: base64('image 1') }],
    ]);
    expect(await t.peopleFiles()).toHaveLength(3);
  });

  it('deletes a candidate with its angles, but not while another persona makes or saves it', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    const [first, second] = (await t.view()).people.map((person) => person.id);
    const other = randomUUID();
    const remove = (candidateId: string) =>
      t.studio.deletePersonCandidate({ personaId: other, candidateId });
    const angles = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await angles.wait;
      return Buffer.from('side');
    });
    const making = t.studio.makePersonViews({ personaId, via, candidateId: first });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(3));
    expect(await remove(first)).toMatchObject({ problem: { code: 'image_busy' } });
    expect(await remove(second)).toMatchObject({ status: 'ok' });
    angles.release();
    expect(await making).toMatchObject({ status: 'ok' });
    expect((await t.view()).people.map((person) => person.id)).toEqual([first]);
    expect(await t.peopleFiles()).toHaveLength(3);
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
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
      via,
      items: { gender: '여성', age: '32세' },
    });
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    const candidateId = (await t.view()).people[0].id;
    expect(await t.studio.savePerson({ personaId, candidateId })).toMatchObject({
      problem: { code: 'image_views' },
    });
    await t.studio.makePersonViews({ personaId, via, candidateId });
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
    await t.studio.makePersonViews({ personaId, via, candidateId: second });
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

  it('shows a person being made to every persona and makes one at a time, but holds up no place', async () => {
    const t = await setup();
    const other = randomUUID();
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('person');
    });
    const making = t.studio.makePersonCandidate({ personaId, via, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalled());
    expect((await t.view(other)).jobs).toMatchObject([{ kind: 'person' }]);
    const person = { personaId: other, via, items: {} };
    expect(await t.studio.makePersonCandidate(person)).toMatchObject({
      problem: { code: 'image_busy' },
    });
    expect(await t.studio.makePlaceCandidate(person)).toMatchObject({ status: 'ok' });
    const candidateId = (await t.view(other)).places[0].id;
    expect(await t.studio.savePlace({ personaId: other, name: '안방', candidateId })).toMatchObject(
      {
        status: 'ok',
      },
    );
    // Only the persona it is made for waits with its deletion.
    expect([t.studio.busy(personaId), t.studio.busy(other)]).toEqual([true, false]);
    release();
    await making;
    expect(await t.view(other)).toMatchObject({ people: [{}], places: [], jobs: [] });
  });
});

describe('the two ways to make an image', () => {
  const ask = { personaId, shot: 'air', ground: '', items: {} };
  const subscription = { ...ask, via: 'subscription' };
  const api = { ...ask, via: 'api' };
  const scope = { service: 'https://admin.example.test', ownerId: 'employee-a' };
  const at = (hour: number) => new Date(2026, 11, 7, hour).getTime();

  it('hands ChatGPT the words of the server and the photos in its order', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    const candidateId = (await t.view()).people[0].id;
    t.plan.images = [{ url: s3('front.jpg') }, { field: 'front' }];
    expect(
      await t.studio.remakePersonView({
        personaId,
        via: 'subscription',
        candidateId,
        view: 'side',
      }),
    ).toMatchObject({ status: 'ok' });
    expect(t.personaImageRequest.mock.lastCall!.slice(1, 4)).toEqual([
      'plan',
      personaId,
      { operation: 'person-views', input: { view: 'side', front: true } },
    ]);
    expect(t.subscribe.mock.lastCall![0]).toMatchObject({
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
      expect(await t.studio.makeImage(subscription)).toMatchObject({
        problem: { code: 'INVALID_RESPONSE' },
      });
    }
    expect(t.subscribe).toHaveBeenCalledTimes(1);
  });

  it('keeps the PNG of a post as it came, up to the draft', async () => {
    const t = await setup();
    t.toJpeg.mockClear();
    await t.studio.makeImage(subscription);
    const [{ id, url }] = (await t.view()).images;
    const files = await t.studio.chosen(scope, personaId, [id], new Set());
    expect(files).toEqual([{ path: join(t.folder(), `${id}.png`), name: '이미지 1.png' }]);
    const created: string[] = [];
    const tools = { imageSize: async () => ({ width: 941, height: 1672 }), webpToPng: vi.fn() };
    const staged = await stageDailyFile(
      files[0].path,
      t.userData,
      tools,
      new AbortController().signal,
      created,
      files[0].name,
    );
    expect([staged.ext, await readFile(created[0], 'utf8')]).toEqual(['png', 'made 1']);
    expect((await t.studio.respond(new Request(url)))!.headers.get('content-type')).toBe(
      'image/png',
    );
    expect(t.toJpeg).not.toHaveBeenCalled();
  });

  it('turns the API on after a failure and off once ChatGPT works again', async () => {
    const t = await setup();
    expect((await t.view()).ways).toEqual({ until: null, api: true });
    t.subscribe.mockRejectedValueOnce(new ViewError('IMAGE_REFUSED', '거절'));
    await t.studio.makeImage(subscription);
    expect((await t.view()).ways).toEqual({ until: null, api: true });
    await t.studio.makeImage(api);
    expect((await t.view()).ways).toEqual({ until: null, api: true });
    await t.studio.makeImage(subscription);
    expect((await t.view()).ways).toEqual({ until: null, api: false });
    expect(await t.studio.makeImage(api)).toMatchObject({ problem: { code: 'image_api_off' } });
    expect(t.makeImage).toHaveBeenCalledTimes(1);
    // Neither a refusal nor the server being away says anything about ChatGPT.
    t.subscribe.mockRejectedValueOnce(new ViewError('IMAGE_REFUSED', '거절'));
    await t.studio.makeImage(subscription);
    t.personaImageRequest.mockRejectedValueOnce(
      new ServiceApiError('끊김', 'SERVICE_UNAVAILABLE', 503),
    );
    await t.studio.makeImage(subscription);
    expect((await t.view()).ways).toEqual({ until: null, api: false });
    t.subscribe.mockRejectedValueOnce(new SubscriptionLimitError(null));
    expect(await t.studio.makeImage(subscription)).toMatchObject({
      problem: { code: 'codex_limit' },
    });
    expect((await t.view()).ways).toEqual({ until: null, api: true });
  });

  it('turns ChatGPT off until its limit starts over, also when an earlier image is finished', async () => {
    const t = await setup();
    const { wait, release } = hold();
    t.subscribe.mockImplementationOnce(async () => {
      await wait;
      return { bytes: Buffer.from('early'), ext: 'png' };
    });
    const early = t.studio.makeImage(subscription);
    await vi.waitFor(() => expect(t.subscribe).toHaveBeenCalled());
    expect(t.studio.subscribing).toBe(true);
    t.subscribe.mockRejectedValueOnce(new SubscriptionLimitError(at(12)));
    expect(await t.studio.makeImage(subscription)).toMatchObject({
      problem: { code: 'codex_limit' },
    });
    release();
    expect(await early).toMatchObject({ status: 'ok' });
    expect(t.studio.subscribing).toBe(false);
    expect(t.views.at(-1)!.ways).toEqual({ until: at(12), api: true });
    expect(await t.studio.makeImage(subscription)).toMatchObject({
      problem: { code: 'codex_limit' },
    });
    expect(t.subscribe).toHaveBeenCalledTimes(2);
    expect(await t.studio.makeImage(api)).toMatchObject({ status: 'ok' });
    t.clock.now = new Date(at(12));
    expect((await t.view()).ways).toEqual({ until: null, api: false });
    expect(await t.studio.makeImage(api)).toMatchObject({ problem: { code: 'image_api_off' } });
    expect(await t.studio.makeImage(subscription)).toMatchObject({ status: 'ok' });
  });

  it('starts over for another employee and another ChatGPT login', async () => {
    const t = await setup();
    t.studio.resetWays();
    expect((await t.view()).ways.api).toBe(false);
    const { wait, release } = hold();
    t.subscribe.mockImplementationOnce(async () => {
      await wait;
      throw new SubscriptionLimitError(at(12));
    });
    const making = t.studio.makeImage(subscription);
    await vi.waitFor(() => expect(t.subscribe).toHaveBeenCalled());
    t.login.ownerId = 'employee-b';
    t.studio.owner('employee-b');
    release();
    await making;
    expect((await t.view()).ways).toEqual({ until: null, api: false });
  });

  it('stops ChatGPT, or the wait for the server’s words, when the app closes', async () => {
    const t = await setup();
    t.studio.resetWays();
    const until = (signal: AbortSignal, error: Error) =>
      new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(error)),
      );
    t.personaImageRequest.mockImplementationOnce((...args) =>
      until(args[5]!, new ServiceApiError('끊김', 'SERVICE_UNAVAILABLE', 503)),
    );
    const asking = t.studio.makeImage(subscription);
    await vi.waitFor(() => expect(t.personaImageRequest).toHaveBeenCalled());
    t.subscribe.mockImplementationOnce((_plan, _photos, signal) =>
      until(signal, new ViewError('IMAGE_CANCELLED', '멈췄습니다.')),
    );
    const making = t.studio.makeImage(subscription);
    await vi.waitFor(() => expect(t.subscribe).toHaveBeenCalled());
    await t.studio.cancelAndWait();
    for (const stopped of [await asking, await making])
      expect(stopped).toMatchObject({ problem: { code: 'IMAGE_CANCELLED' } });
    expect([t.studio.active, (await t.view()).ways.api]).toEqual([false, false]);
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
    await t.studio.makePlaceCandidate({ personaId, via, items });
    await t.studio.makePlaceCandidate({ personaId, via, items: {} });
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

  it('shows the same candidates to every persona, makes one at a time and saves meanwhile', async () => {
    const t = await setup();
    await t.studio.makePlaceCandidate({ personaId, via, items: {} });
    const [candidateId] = await ids(t);
    expect(await ids(t, other)).toEqual([candidateId]);
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('image');
    });
    const making = t.studio.makePlaceCandidate({ personaId, via, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(2));
    expect((await t.view(other)).jobs).toMatchObject([{ kind: 'place' }]);
    expect(await t.studio.makePlaceCandidate({ personaId: other, via, items: {} })).toMatchObject({
      problem: { code: 'image_busy' },
    });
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
    await t.studio.makePlaceCandidate({ personaId, via, items: {} });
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
  it('makes four images at once for an employee and refuses the fifth', async () => {
    const t = await setup();
    const { wait, release } = hold();
    t.makeImage.mockImplementation(async () => {
      await wait;
      return Buffer.from('image');
    });
    const other = randomUUID();
    const make = (id: string) =>
      t.studio.makeImage({ personaId: id, via, shot: 'air', ground: '', items: {} });
    const running = [make(personaId), make(personaId), make(personaId), make(other)];
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(4));
    expect(await make(personaId)).toMatchObject({ problem: { code: 'image_busy' } });
    expect(await t.view()).toMatchObject({ running: 4, jobs: [{}, {}, {}] });
    expect([t.studio.active, t.studio.busy(other)]).toEqual([true, true]);
    release();
    await Promise.all(running);
    expect((await t.view()).images).toHaveLength(3);
    expect([t.studio.active, t.studio.busy(other)]).toEqual([false, false]);
  });

  it('keeps an image whose connection check failed while it was made', async () => {
    const t = await setup();
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('late image');
    });
    const making = t.studio.makePersonCandidate({ personaId, via, items: {} });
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
    expect(await t.studio.makePersonViews({ personaId, via, candidateId })).toMatchObject({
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
    const making = t.studio.makePersonCandidate({ personaId, via, items: {} });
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
    const making = t.studio.makePersonCandidate({ personaId, via, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalled());
    await t.studio.cancelAndWait();
    expect(await making).toMatchObject({ problem: { code: 'IMAGE_CANCELLED' } });
    expect(t.studio.active).toBe(false);
  });

  it('deletes the folder of a removed persona and keeps the people and places', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, via, items: {} });
    await t.studio.makePlaceCandidate({ personaId, via, items: {} });
    await t.studio.makeImage({ personaId, via, shot: 'air', ground: '', items: {} });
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

  it('reads how the saved person was described, for the form and for ChatGPT', async () => {
    const t = await setup();
    t.saved.personas = [{ personaId, person: person(1), places: [] }];
    expect((await t.studio.list()).personas![0].person!.description).toBe('나이: 32세');
    const scope = { service: 'https://admin.example.test', ownerId: 'employee-a' };
    expect(await t.studio.about(scope, personaId)).toEqual({
      avoid: [],
      looks: '나이: 32세',
    });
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
    t.studio.makePersonCandidate({ personaId, via, items, ownerId: 'employee-b' }),
    t.studio.makePersonCandidate({ personaId, via, items: { outfit: '원피스' } }),
    t.studio.makePersonCandidate({ personaId, via: 'google', items }),
    t.studio.makePersonCandidate({ personaId, items }),
    t.studio.makePersonCandidate({ personaId, via, items: { gender: 'a'.repeat(201) } }),
    t.studio.makePlaceCandidate({ personaId, via, items: { place: '거실\n주방' } }),
    t.studio.remakePersonView({ personaId, via, candidateId: 'x', view: 'front' }),
    t.studio.savePlace({ personaId, name: '현관', candidateId: 'x', path: '/etc/passwd' }),
    t.studio.renamePlace({ personaId, placeId, name: '가'.repeat(41) }),
    t.studio.deletePlace({ personaId, placeId: '../person' }),
    t.studio.makePersonCandidate({ personaId, via, photo: true }),
    t.studio.deleteImage({ personaId, imageId: 'x', path: '/etc/passwd' }),
    t.studio.changePose({ personaId, via, imageId: 'x', pose: '' }),
    t.studio.changePose({ personaId, imageId: 'x' }),
  ])
    expect(await call).toMatchObject({ status: 'error', problem: { code: 'image_input' } });
  expect(t.makeImage).not.toHaveBeenCalled();
  expect(t.personaImageRequest).not.toHaveBeenCalled();
});

describe('images for posts', () => {
  const ask = {
    personaId,
    via,
    shot: 'full',
    place: { text: ' 커피숍 밖 테라스 ' },
    hide: 'none',
    hideText: '',
  };
  const above = { personaId, via, shot: 'air', ground: ' 보도블록 ' };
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
    // ChatGPT is told what was worn last, once each and newest first.
    expect(await t.studio.about(scope, personaId)).toEqual({
      avoid: ['베이지 니트', '검은 코트'],
    });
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
        ['찍는 방식: 전신샷', '장소: AI가 정함', '얼굴 가리기: 직접 입력'],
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
    const pose = (by: string, imageId = first.id) =>
      t.studio.changePose({ personaId, via: by, imageId });
    t.makeImage.mockClear();
    expect((await pose('api')).problem).toBeNull();
    expect(t.makeImage.mock.calls.map(sent)).toEqual([['images', { photo: base64('image 1') }]]);
    t.plan.images = [{ url: s3('front.jpg') }, { field: 'photo' }];
    // The image may go to the trash while the new one is made.
    const { wait, release } = hold();
    const make = t.subscribe.getMockImplementation()!;
    t.subscribe.mockImplementationOnce(async (...args) => {
      await wait;
      return make(...args);
    });
    const posing = pose('subscription');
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
    expect((await t.studio.about(scope, personaId)).avoid).toEqual(['니트']);
    expect((await pose('subscription')).problem?.code).toBe('image_gone');
    expect([t.subscribe.mock.calls.length, (await t.view()).jobs]).toEqual([1, []]);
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

  it('names a file in the trash as Windows takes it', () => {
    const name = (persona: string) => trashName(persona, new Date(2026, 11, 8, 14, 23, 1));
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
