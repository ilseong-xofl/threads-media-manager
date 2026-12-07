import { expect, it, vi } from 'vitest';
import { IPC } from '../shared/contracts';
import { handleImageRequest } from './image-ipc';

const actions = () => ({
  list: vi.fn(),
  studio: vi.fn(),
  makePersonCandidate: vi.fn(),
  makePersonViews: vi.fn(),
  remakePersonView: vi.fn(),
  deletePersonCandidate: vi.fn(),
  savePerson: vi.fn(),
  makePlaceCandidate: vi.fn(),
  previewPlace: vi.fn(),
  savePlace: vi.fn(),
  renamePlace: vi.fn(),
  deletePlace: vi.fn(),
  pickPhoto: vi.fn(),
  addPhoto: vi.fn(),
  removePhoto: vi.fn(),
  makeImage: vi.fn(),
  changePose: vi.fn(),
  saveImage: vi.fn(),
  pickImages: vi.fn(),
  addImages: vi.fn(),
});
const routes = [
  [IPC.imageStudio, 'studio'],
  [IPC.makePersonCandidate, 'makePersonCandidate'],
  [IPC.makePersonViews, 'makePersonViews'],
  [IPC.remakePersonView, 'remakePersonView'],
  [IPC.deletePersonCandidate, 'deletePersonCandidate'],
  [IPC.savePerson, 'savePerson'],
  [IPC.makePlaceCandidate, 'makePlaceCandidate'],
  [IPC.previewPlace, 'previewPlace'],
  [IPC.savePlace, 'savePlace'],
  [IPC.renamePlace, 'renamePlace'],
  [IPC.deletePlace, 'deletePlace'],
  [IPC.pickImagePhoto, 'pickPhoto'],
  [IPC.addImagePhoto, 'addPhoto'],
  [IPC.removeImagePhoto, 'removePhoto'],
  [IPC.makeImage, 'makeImage'],
  [IPC.changeImagePose, 'changePose'],
  [IPC.saveImage, 'saveImage'],
  [IPC.pickImages, 'pickImages'],
  [IPC.addImages, 'addImages'],
] as const;

it('routes each fixed channel to its one action', () => {
  const images = actions();
  const input = { personaId: 'persona' };
  handleImageRequest(IPC.personaImages, [], images);
  expect(images.list).toHaveBeenCalledWith();
  for (const [channel, action] of routes) {
    handleImageRequest(channel, [input], images);
    expect(images[action]).toHaveBeenCalledWith(input);
  }
});

it('rejects unknown operations and wrong argument counts before any work', () => {
  const images = actions();
  expect(() => handleImageRequest('tmm:image:fetch', ['https://example.com'], images)).toThrow();
  expect(() => handleImageRequest(IPC.personaImages, [{ ownerId: 'other' }], images)).toThrow();
  for (const [channel] of routes) {
    expect(() => handleImageRequest(channel, [], images)).toThrow();
    expect(() => handleImageRequest(channel, [{}, {}], images)).toThrow();
  }
  for (const action of Object.values(images)) expect(action).not.toHaveBeenCalled();
});
