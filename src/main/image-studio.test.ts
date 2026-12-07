import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageStudioView, PhotoCrop } from '../shared/persona-images';
import { ViewError } from './collection';
import { DailyMediaLibrary } from './daily-media';
import { ImageStudio, imageFolderName } from './image-studio';
import type { uploadPublicationFile } from './publication-s3-upload';
import { ServiceApiError, type ServiceApiClient } from './service-api';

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
  const personaImageRequest = vi.fn<ServiceApiClient['personaImageRequest']>(
    async (_context, operation, _persona, body) => {
      if (operation === 'list') return saved;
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
  const toJpeg = vi.fn(async (source: string, destination: string, crop?: PhotoCrop) => {
    await copyFile(source, destination);
    return crop ? { width: crop.width, height: crop.height } : { width: 640, height: 480 };
  });
  const upload = vi.fn<typeof uploadPublicationFile>(async () => {});
  const views: ImageStudioView[] = [];
  const pickPhoto = vi.fn<() => Promise<string | null>>(async () => null);
  const download = vi.fn<typeof fetch>(async () => new Response('saved photo'));
  const work: { folder: string | null } = { folder: join(userData, 'work') };
  await mkdir(join(userData, 'work'));
  const pickImages = vi.fn<(folder: string) => Promise<string[] | null>>(async () => null);
  const studio = new ImageStudio({
    client: client as unknown as ServiceApiClient,
    userData,
    service: 'https://admin.example.test',
    toJpeg,
    pickPhoto,
    pickImages,
    workFolder: () => work.folder,
    now: () => new Date(2026, 11, 7, 9, 5, 3),
    imageSize: async (path) => ({
      width: (await readFile(path, 'utf8')).startsWith('small') ? 300 : 1080,
      height: 1920,
    }),
    webpToPng: (source, target) => copyFile(source, target),
    onChange: (view) => views.push(view),
    upload,
    fetch: download,
  });
  const folder = (ownerId = 'employee-a') =>
    join(
      userData,
      'image-studio',
      DailyMediaLibrary.partition({ service: 'https://admin.example.test', ownerId }),
      personaId,
    );
  const files = async (ownerId?: string) =>
    (await readdir(folder(ownerId)).catch(() => [])).filter((name) => /\.(jpg|png)$/.test(name));
  const view = async () => (await studio.studio({ personaId })).studio!;
  const photo = join(userData, 'photo.png');
  await writeFile(photo, 'photo');
  return {
    studio,
    login,
    client,
    makeImage,
    personaImageRequest,
    saved,
    toJpeg,
    upload,
    views,
    pickPhoto,
    pickImages,
    work,
    userData,
    download,
    files,
    view,
    photo,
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
  it('makes a person from the filled items, then the face and the profile from its photos', async () => {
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
      ['person-views', { view: 'face', front: base64('image 1') }],
      ['person-views', { view: 'profile', front: base64('image 1'), face: base64('image 2') }],
    ]);
    const { people, jobs, running } = await t.view();
    expect(people[0].views.face).toMatch(/^threads-daily:\/\/file\/[a-f0-9]{32}$/);
    expect(people[0].views.profile).not.toBeNull();
    expect([jobs, running]).toEqual([[], 0]);
    const shown = await t.studio.respond(new Request(people[0].url));
    expect(await shown!.text()).toBe('image 1');
  });

  it('makes only the angle that is missing after one failed', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const candidateId = (await t.view()).people[0].id;
    t.makeImage.mockResolvedValueOnce(Buffer.from('face'));
    t.makeImage.mockRejectedValueOnce(new ServiceApiError('거절', 'IMAGE_REFUSED', 422));
    expect(await t.studio.makePersonViews({ personaId, candidateId })).toMatchObject({
      status: 'error',
      problem: { code: 'IMAGE_REFUSED' },
    });
    expect((await t.view()).people[0].views).toMatchObject({ profile: null });
    t.makeImage.mockClear();
    await t.studio.makePersonViews({ personaId, candidateId });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['person-views', { view: 'profile', front: base64('image 1'), face: base64('face') }],
    ]);
  });

  it('changes an angle as asked from the shown photo, or makes it afresh, and drops the old one', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    const candidateId = (await t.view()).people[0].id;
    await t.studio.makePersonViews({ personaId, candidateId });
    t.makeImage.mockClear();
    const remake = (request: string) =>
      t.studio.remakePersonView({ personaId, candidateId, view: 'face', request });
    await remake(' 머리를 귀 뒤로 넘김 ');
    await remake('');
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      [
        'person-views',
        {
          view: 'face',
          front: base64('image 1'),
          current: base64('image 2'),
          request: '머리를 귀 뒤로 넘김',
        },
      ],
      ['person-views', { view: 'face', front: base64('image 1') }],
    ]);
    expect(await t.files()).toHaveLength(3);
  });

  it('makes a person from an uploaded photo alone', async () => {
    const t = await setup();
    expect(await t.studio.pickPhoto({ personaId, use: 'person' })).toMatchObject({
      status: 'cancelled',
    });
    t.pickPhoto.mockResolvedValueOnce(t.photo);
    await t.studio.pickPhoto({ personaId, use: 'person' });
    expect((await t.view()).personPhoto).toMatchObject({ width: 640, height: 480 });
    await t.studio.makePersonCandidate({ personaId, photo: true });
    expect(sent(t.makeImage.mock.calls[0])).toEqual([
      'person-candidates',
      { photo: base64('photo') },
    ]);
  });

  it('says why a photo cannot be used and keeps the one there was', async () => {
    const t = await setup();
    await t.studio.addPhoto({ personaId, use: 'person', path: t.photo });
    const before = (await t.view()).personPhoto;
    t.toJpeg.mockRejectedValueOnce(new ViewError('photo_heic', 'JPG나 PNG로 올려 주세요.'));
    expect(await t.studio.addPhoto({ personaId, use: 'person', path: '/a.heic' })).toEqual({
      status: 'error',
      problem: { code: 'photo_heic', message: 'JPG나 PNG로 올려 주세요.' },
    });
    expect((await t.view()).personPhoto).toEqual(before);
  });

  it('saves the three photos and only then drops every candidate; a repeated save sends the same', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: { gender: '여성', age: '32세' } });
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
    expect(await t.files()).toHaveLength(4);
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
        images: ['front', 'face', 'profile'].map((role, index) => ({ role, ...files[index] })),
      },
    ]);
    expect((await t.view()).people).toEqual([]);
    expect(await t.files()).toEqual([]);
  });
});

describe('places', () => {
  it('puts the person into a candidate once and saves the place without the person', async () => {
    const t = await setup();
    await t.studio.makePlaceCandidate({ personaId, items: { place: '안방 문 앞' } });
    const [{ id: candidateId, place }] = (await t.view()).places;
    expect(place).toBe('안방 문 앞');
    const source = { candidateId };
    await t.studio.previewPlace({ personaId, source });
    await t.studio.previewPlace({ personaId, source });
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      ['place-candidates', { items: { place: '안방 문 앞' } }],
      ['place-previews', { photo: base64('image 1') }],
    ]);
    expect(await t.studio.savePlace({ personaId, name: ' ', source })).toMatchObject({
      problem: { code: 'image_input' },
    });
    await t.studio.savePlace({ personaId, name: ' 안방 ', source });
    const body = t.personaImageRequest.mock.lastCall!;
    expect(body[3]).toMatchObject({ name: '안방', image: { size: 7 } });
    expect(body[4]!.replaceAll('-', '')).toBe(candidateId);
    expect(await t.files()).toEqual([]);
  });

  it('asks once for the person in a place, and saves no place while a candidate is made', async () => {
    const t = await setup();
    await t.studio.makePlaceCandidate({ personaId, items: {} });
    const [{ id: candidateId }] = (await t.view()).places;
    const source = { candidateId };
    const { wait, release } = hold();
    t.makeImage.mockImplementation(async () => {
      await wait;
      return Buffer.from('image');
    });
    const previews = [1, 2].map(() => t.studio.previewPlace({ personaId, source }));
    const making = t.studio.makePlaceCandidate({ personaId, items: {} });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(3));
    expect(await t.studio.savePlace({ personaId, name: '안방', source })).toMatchObject({
      problem: { code: 'image_busy' },
    });
    release();
    expect(await Promise.all([...previews, making])).toMatchObject(Array(3).fill({ status: 'ok' }));
    expect(t.makeImage).toHaveBeenCalledTimes(3);
    expect(t.personaImageRequest).not.toHaveBeenCalled();
  });

  it('cuts an uploaded photo once for each part, so the same save goes out again', async () => {
    const t = await setup();
    await t.studio.addPhoto({ personaId, use: 'place', path: t.photo });
    const crop = { x: 185, y: 0, width: 270, height: 480 };
    await t.studio.previewPlace({ personaId, source: { crop } });
    expect((await t.view()).placePhoto!.preview).toMatchObject({ crop });
    t.personaImageRequest.mockRejectedValueOnce(
      new ServiceApiError('끊김', 'SERVICE_UNAVAILABLE', 503),
    );
    const save = () => t.studio.savePlace({ personaId, name: '현관', source: { crop } });
    expect(await save()).toMatchObject({ status: 'error' });
    expect(await save()).toMatchObject({ status: 'ok' });
    expect(t.toJpeg).toHaveBeenCalledTimes(2);
    expect(await t.files()).toEqual([]);
  });

  it('forgets the person made for a part that was moved', async () => {
    const t = await setup();
    await t.studio.addPhoto({ personaId, use: 'place', path: t.photo });
    const crop = { x: 0, y: 0, width: 270, height: 480 };
    await t.studio.previewPlace({ personaId, source: { crop } });
    await t.studio.previewPlace({ personaId, source: { crop: { ...crop, x: 10 } } });
    expect((await t.view()).placePhoto!.preview!.crop.x).toBe(10);
    expect(await t.files()).toHaveLength(3);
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
    const make = (id: string) => t.studio.makePlaceCandidate({ personaId: id, items: {} });
    const running = [make(personaId), make(personaId), make(personaId), make(other)];
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(4));
    expect(await make(personaId)).toMatchObject({ problem: { code: 'image_busy' } });
    expect(await t.view()).toMatchObject({ running: 4, jobs: [{}, {}, {}] });
    expect([t.studio.active, t.studio.busy(other)]).toEqual([true, true]);
    release();
    await Promise.all(running);
    expect((await t.view()).places).toHaveLength(3);
    expect([t.studio.active, t.studio.busy(other)]).toEqual([false, false]);
  });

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
    expect([(await t.files('employee-a')).length, await t.files('employee-b')]).toEqual([1, []]);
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

  it('deletes the folder of a removed persona', async () => {
    const t = await setup();
    await t.studio.makePersonCandidate({ personaId, items: {} });
    await t.studio.remove(
      { service: 'https://admin.example.test', ownerId: 'employee-a' },
      personaId,
    );
    expect(await t.files()).toEqual([]);
  });
});

describe('what the server keeps', () => {
  const person = (version: number) => ({
    version,
    description: '나이: 32세',
    images: ['front', 'face', 'profile'].map((role) => ({ role, url: s3(`${role}.jpg`) })),
  });

  it('reads a saved photo once, and asks for a new address when the old one ended', async () => {
    const t = await setup();
    t.saved.personas = [{ personaId, person: person(1), places: [] }];
    const face = (await t.studio.list()).personas![0].person!.face;
    t.download.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await (await t.studio.respond(new Request(face)))!.text()).toBe('saved photo');
    expect(t.personaImageRequest).toHaveBeenCalledTimes(2);
    await t.studio.respond(new Request(face));
    expect(t.download).toHaveBeenCalledTimes(2);
    expect((await t.studio.list()).personas![0].person!.face).toBe(face);
    t.saved.personas = [{ personaId, person: person(2), places: [] }];
    expect((await t.studio.list()).personas![0].person!.face).not.toBe(face);
  });

  it('reads how the saved person was described, for the form and for ChatGPT', async () => {
    const t = await setup();
    t.saved.personas = [{ personaId, person: person(1), places: [] }];
    expect((await t.studio.list()).personas![0].person!.description).toBe('나이: 32세');
    const scope = { service: 'https://admin.example.test', ownerId: 'employee-a' };
    expect(await t.studio.about(scope, personaId, 'image')).toEqual({
      avoid: [],
      looks: '나이: 32세',
    });
    t.saved.personas = [
      { personaId, person: { ...person(1), description: undefined }, places: [] },
    ];
    expect((await t.studio.list()).problem?.code).toBe('INVALID_RESPONSE');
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
    t.studio.makePersonCandidate({ personaId, items: { gender: 'a'.repeat(201) } }),
    t.studio.makePlaceCandidate({ personaId, items: { place: '거실\n주방' } }),
    t.studio.remakePersonView({ personaId, candidateId: 'x', view: 'back', request: '' }),
    t.studio.previewPlace({ personaId, source: { path: '/etc/passwd' } }),
    t.studio.renamePlace({ personaId, placeId, name: '가'.repeat(41) }),
    t.studio.deletePlace({ personaId, placeId: '../person' }),
    t.studio.addPhoto({ personaId, use: 'avatar', path: t.photo }),
  ])
    expect(await call).toMatchObject({ status: 'error', problem: { code: 'image_input' } });
  expect(t.makeImage).not.toHaveBeenCalled();
  expect(t.personaImageRequest).not.toHaveBeenCalled();
  expect(await readFile(t.photo, 'utf8')).toBe('photo');
});

describe('images for posts', () => {
  const ask = { personaId, place: { text: ' 커피숍 밖 테라스 ' }, hide: 'none', hideText: '' };
  const scope = { service: 'https://admin.example.test', ownerId: 'employee-a' };

  it('sends the place, how the face is hidden and the filled items', async () => {
    const t = await setup();
    const items = { outfit: '베이지 니트', nails: '' };
    const inputs = [
      { ...ask, items },
      { ...ask, place: { id: placeId }, hide: 'own', hideText: ' 꽃다발로 가림 ', items: {} },
      { ...ask, place: { text: '' }, hide: 'own', items: { outfit: '검은 코트' } },
      { ...ask, hide: 'phone', hideText: '남은 글', items },
    ];
    for (const input of inputs) expect((await t.studio.makeImage(input)).problem).toBeNull();
    expect(t.makeImage.mock.calls.map(sent)).toEqual([
      [
        'images',
        { place: { text: '커피숍 밖 테라스' }, hide: 'none', items: { outfit: '베이지 니트' } },
      ],
      ['images', { place: { id: placeId }, hide: 'own', hideText: '꽃다발로 가림', items: {} }],
      ['images', { place: { text: '' }, hide: 'own', items: { outfit: '검은 코트' } }],
      [
        'images',
        { place: { text: '커피숍 밖 테라스' }, hide: 'phone', items: { outfit: '베이지 니트' } },
      ],
    ]);
    expect((await t.view()).images.ai).toHaveLength(4);
    // ChatGPT is told what was worn last, once each and newest first.
    expect(await t.studio.about(scope, personaId, 'image')).toEqual({
      avoid: ['베이지 니트', '검은 코트'],
    });
    for (const wrong of [
      { ...ask, items, hide: 'toString' },
      { ...ask, items, place: { id: 'somewhere' } },
      { ...ask, items, place: { id: placeId, text: '' } },
      { ...ask, items: { gender: '여성' } },
    ])
      expect((await t.studio.makeImage(wrong)).problem?.code).toBe('image_input');
    expect(t.makeImage).toHaveBeenCalledTimes(4);
  });

  it('puts a new pose right after its image, which stays', async () => {
    const t = await setup();
    await t.studio.makeImage({ ...ask, items: {} });
    await t.studio.makeImage({ ...ask, items: {} });
    const [first, second] = (await t.view()).images.ai;
    const { wait, release } = hold();
    t.makeImage.mockImplementationOnce(async () => {
      await wait;
      return Buffer.from('posed');
    });
    const posing = t.studio.changePose({ personaId, imageId: first.id, pose: ' 손을 흔듦 ' });
    await vi.waitFor(() => expect(t.makeImage).toHaveBeenCalledTimes(3));
    expect((await t.view()).jobs).toMatchObject([{ kind: 'image', target: first.id, shelf: 'ai' }]);
    release();
    expect((await posing).problem).toBeNull();
    expect(sent(t.makeImage.mock.calls[2])).toEqual([
      'images',
      { photo: base64('image 1'), pose: '손을 흔듦' },
    ]);
    const shown = (await t.view()).images.ai.map((image) => image.id);
    expect([shown.length, shown[0], shown[2]]).toEqual([3, first.id, second.id]);
    expect(await t.files()).toHaveLength(3);
  });

  it('saves images under the persona’s name, also two within one second', async () => {
    const t = await setup();
    await t.studio.makeImage({ ...ask, items: {} });
    const [{ id: imageId }] = (await t.view()).images.ai;
    for (let count = 0; count < 2; count += 1)
      expect(
        (await t.studio.saveImage({ personaId, imageId, name: '미카: ../집.' })).problem,
      ).toBeNull();
    const folder = join(t.userData, 'work', '일상 이미지', '미카_ .._집');
    expect((await readdir(folder)).sort()).toEqual([
      '미카_ .._집_20261207_090503.jpg',
      '미카_ .._집_20261207_090503_2.jpg',
    ]);
    expect(await readFile(join(folder, '미카_ .._집_20261207_090503.jpg'), 'utf8')).toBe('image 1');
    t.work.folder = null;
    expect((await t.studio.saveImage({ personaId, imageId, name: '미카' })).problem?.code).toBe(
      'image_folder',
    );
  });

  it('makes any persona name a folder Windows accepts', () => {
    expect(
      [
        '미카',
        '..',
        ' . ',
        'a/b\\c',
        'CON',
        'con.txt',
        'Lpt1',
        'Console',
        '엄마 ',
        'x:*?"<>|\n',
      ].map(imageFolderName),
    ).toEqual([
      '미카',
      '페르소나',
      '페르소나',
      'a_b_c',
      '_CON',
      '_con.txt',
      '_Lpt1',
      'Console',
      '엄마',
      'x________',
    ]);
  });

  it('loads images from files by the attachment rules, all of a choice or none', async () => {
    const t = await setup();
    const file = async (name: string, text = name) => {
      await writeFile(join(t.userData, name), text);
      return join(t.userData, name);
    };
    t.pickImages.mockResolvedValueOnce([await file('b.png'), await file('a.webp')]);
    expect((await t.studio.pickImages({ personaId, name: '미카' })).status).toBe('ok');
    expect(t.pickImages).toHaveBeenCalledWith(join(t.userData, 'work', '일상 이미지', '미카'));
    expect((await t.studio.pickImages({ personaId, name: '미카' })).status).toBe('cancelled');
    for (const [name, code] of [
      ['small.jpg', 'daily_media_image'],
      ['clip.mp4', 'image_format'],
    ])
      expect(
        (await t.studio.addImages({ personaId, paths: [await file('c.jpg'), await file(name)] }))
          .problem?.code,
      ).toBe(code);
    expect(await t.files()).toHaveLength(2);
    await t.studio.addImages({ personaId, paths: [await file('c.jpg')] });
    const { images } = await t.view();
    expect(images.photo.map((image) => image.loaded)).toEqual([true, true, true]);
    const served = await t.studio.respond(new Request(images.photo[1].url));
    expect([served?.headers.get('content-type'), await served?.text()]).toEqual([
      'image/png',
      'a.webp',
    ]);
    // A pose made from a loaded image can be saved, and goes on the same shelf.
    await t.studio.changePose({ personaId, imageId: images.photo[0].id, pose: '' });
    const after = (await t.view()).images;
    expect(after.photo.map((image) => image.loaded)).toEqual([true, false, true, true]);
    expect(after.ai).toEqual([]);
    const ids = [after.photo[3].id, after.photo[1].id];
    const { files } = await t.studio.chosen(scope, personaId, 'photo', ids);
    expect(files.map((item) => item.name)).toEqual(['c.jpg', '이미지 2.jpg']);
  });

  it('empties only the shelf of a draft, and keeps an image finished since then', async () => {
    const t = await setup();
    await t.studio.addImages({ personaId, paths: [t.photo] });
    await t.studio.makeImage({ ...ask, items: {} });
    const [{ id }] = (await t.view()).images.ai;
    const { shown } = await t.studio.chosen(scope, personaId, 'ai', [id]);
    await t.studio.makeImage({ ...ask, items: {} });
    await t.studio.clear(scope, personaId, 'ai', shown);
    const { images } = await t.view();
    expect([images.ai.length, images.photo.length]).toEqual([1, 1]);
    expect(images.ai[0].id).not.toBe(id);
    expect(await t.files()).toHaveLength(2);
    await expect(t.studio.chosen(scope, personaId, 'ai', [id])).rejects.toThrow(ViewError);
  });
});
