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
  deletePlaceCandidate: Action;
  savePlace: Action;
  renamePlace: Action;
  deletePlace: Action;
  pickOutfit: Action;
  makeImage: Action;
  changePose: Action;
  downloadImage: Action;
  deleteImage: Action;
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
    case IPC.deletePlaceCandidate:
      return images.deletePlaceCandidate(args[0]);
    case IPC.savePlace:
      return images.savePlace(args[0]);
    case IPC.renamePlace:
      return images.renamePlace(args[0]);
    case IPC.deletePlace:
      return images.deletePlace(args[0]);
    case IPC.pickOutfit:
      return images.pickOutfit(args[0]);
    case IPC.makeImage:
      return images.makeImage(args[0]);
    case IPC.changeImagePose:
      return images.changePose(args[0]);
    case IPC.downloadImage:
      return images.downloadImage(args[0]);
    case IPC.deleteImage:
      return images.deleteImage(args[0]);
    default:
      throw new Error('Unknown image request');
  }
}
