import { IPC } from '../shared/contracts';
import type { ImageResult } from '../shared/persona-images';

type Action = (input: unknown) => Promise<ImageResult>;
export interface ImageActions {
  list(): Promise<ImageResult>;
  studio: Action;
  makePersonCandidate: Action;
  makePersonViews: Action;
  remakePersonView: Action;
  deletePersonCandidate: Action;
  savePerson: Action;
  makePlaceCandidate: Action;
  previewPlace: Action;
  savePlace: Action;
  renamePlace: Action;
  deletePlace: Action;
  pickPhoto: Action;
  addPhoto: Action;
  removePhoto: Action;
  makeImage: Action;
  changePose: Action;
  saveImage: Action;
  pickImages: Action;
  addImages: Action;
}

/** Called only after the main frame and service-access checks. No arbitrary endpoint IPC. */
export function handleImageRequest(
  channel: string,
  args: unknown[],
  images: ImageActions,
): Promise<ImageResult> {
  if (channel === IPC.personaImages) {
    if (args.length) throw new Error('Unexpected arguments');
    return images.list();
  }
  if (args.length !== 1) throw new Error('Unexpected arguments');
  switch (channel) {
    case IPC.imageStudio:
      return images.studio(args[0]);
    case IPC.makePersonCandidate:
      return images.makePersonCandidate(args[0]);
    case IPC.makePersonViews:
      return images.makePersonViews(args[0]);
    case IPC.remakePersonView:
      return images.remakePersonView(args[0]);
    case IPC.deletePersonCandidate:
      return images.deletePersonCandidate(args[0]);
    case IPC.savePerson:
      return images.savePerson(args[0]);
    case IPC.makePlaceCandidate:
      return images.makePlaceCandidate(args[0]);
    case IPC.previewPlace:
      return images.previewPlace(args[0]);
    case IPC.savePlace:
      return images.savePlace(args[0]);
    case IPC.renamePlace:
      return images.renamePlace(args[0]);
    case IPC.deletePlace:
      return images.deletePlace(args[0]);
    case IPC.pickImagePhoto:
      return images.pickPhoto(args[0]);
    case IPC.addImagePhoto:
      return images.addPhoto(args[0]);
    case IPC.removeImagePhoto:
      return images.removePhoto(args[0]);
    case IPC.makeImage:
      return images.makeImage(args[0]);
    case IPC.changeImagePose:
      return images.changePose(args[0]);
    case IPC.saveImage:
      return images.saveImage(args[0]);
    case IPC.pickImages:
      return images.pickImages(args[0]);
    case IPC.addImages:
      return images.addImages(args[0]);
    default:
      throw new Error('Unknown image request');
  }
}
