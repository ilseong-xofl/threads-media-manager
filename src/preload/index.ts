import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { AUTH_STATE_CHANGED, type AppAuthState } from '../shared/service-auth';
import { DAILY_UPLOAD_PROGRESS, IPC, type ThreadsMediaApi } from '../shared/contracts';
import { DAILY_MEDIA_LIMIT, type DailyUpload } from '../shared/daily';
import { IMAGE_STUDIO_CHANGED, type ImageStudioView } from '../shared/persona-images';
const api: ThreadsMediaApi = {
  getAuthState: () => ipcRenderer.invoke(IPC.getAuthState),
  getManagedThreadsAccounts: () => ipcRenderer.invoke(IPC.managedThreadsAccounts),
  deleteManagedThreadsAccount: (input) =>
    ipcRenderer.invoke(IPC.deleteManagedThreadsAccount, input),
  registerManagedThreadsAccount: (input) =>
    ipcRenderer.invoke(IPC.registerManagedThreadsAccount, input),
  replaceManagedThreadsToken: (input) => ipcRenderer.invoke(IPC.replaceManagedThreadsToken, input),
  updateManagedThreadsAccount: (input) =>
    ipcRenderer.invoke(IPC.updateManagedThreadsAccount, input),
  recheckManagedThreadsAccount: (input) =>
    ipcRenderer.invoke(IPC.recheckManagedThreadsAccount, input),
  refreshManagedThreadsToken: (input) => ipcRenderer.invoke(IPC.refreshManagedThreadsToken, input),
  retryManagedThreadsAccount: (input) => ipcRenderer.invoke(IPC.retryManagedThreadsAccount, input),
  unfixManagedThreadsAccount: (input) => ipcRenderer.invoke(IPC.unfixManagedThreadsAccount, input),
  getMobilePublications: (input) => ipcRenderer.invoke(IPC.mobilePublications, input),
  getMobilePublicationStatuses: () => ipcRenderer.invoke(IPC.mobilePublicationStatuses),
  sendMobilePublication: (input) => ipcRenderer.invoke(IPC.sendMobilePublication, input),
  retryMobilePublication: (input) => ipcRenderer.invoke(IPC.retryMobilePublication, input),
  cancelPendingMobilePublication: (input) =>
    ipcRenderer.invoke(IPC.cancelPendingMobilePublication, input),
  recallMobilePublication: (input) => ipcRenderer.invoke(IPC.recallMobilePublication, input),
  getDaily: () => ipcRenderer.invoke(IPC.daily),
  saveDailyPersona: (input) => ipcRenderer.invoke(IPC.saveDailyPersona, input),
  deleteDailyPersona: (input) => ipcRenderer.invoke(IPC.deleteDailyPersona, input),
  generateDailyPosts: (input) => ipcRenderer.invoke(IPC.generateDailyPosts, input),
  translateDailyPost: (input) => ipcRenderer.invoke(IPC.translateDailyPost, input),
  setDailyPersonaMode: (input) => ipcRenderer.invoke(IPC.setDailyPersonaMode, input),
  addDailyPost: (input) => ipcRenderer.invoke(IPC.addDailyPost, input),
  saveDailyPost: (input) => ipcRenderer.invoke(IPC.saveDailyPost, input),
  deleteDailyPost: (input) => ipcRenderer.invoke(IPC.deleteDailyPost, input),
  sendDailyPost: (input) => ipcRenderer.invoke(IPC.sendDailyPost, input),
  writeDailyCaption: (input) => ipcRenderer.invoke(IPC.writeDailyCaption, input),
  cancelDailySend: (input) => ipcRenderer.invoke(IPC.cancelDailySend, input),
  getDailyReplies: (input) => ipcRenderer.invoke(IPC.dailyReplies, input),
  translateDailyReplies: (input) => ipcRenderer.invoke(IPC.translateDailyReplies, input),
  openDailyReplyLink: (input) => ipcRenderer.invoke(IPC.openDailyReplyLink, input),
  addDailyAnswer: (input) => ipcRenderer.invoke(IPC.addDailyAnswer, input),
  saveDailyAnswer: (input) => ipcRenderer.invoke(IPC.saveDailyAnswer, input),
  deleteDailyAnswer: (input) => ipcRenderer.invoke(IPC.deleteDailyAnswer, input),
  sendDailyAnswers: (input) => ipcRenderer.invoke(IPC.sendDailyAnswers, input),
  cancelDailyAnswer: (input) => ipcRenderer.invoke(IPC.cancelDailyAnswer, input),
  pickDailyMedia: (input) => ipcRenderer.invoke(IPC.pickDailyMedia, input),
  addDailyMedia: async ({ files, ...input }) => {
    try {
      if (!Array.isArray(files) || files.length < 1 || files.length > DAILY_MEDIA_LIMIT)
        throw new Error('Invalid drop');
      // Only Electron can extract the native path of a real dropped File (as for 등록).
      const paths = files.map((file) => webUtils.getPathForFile(file));
      if (paths.some((path) => !path)) throw new Error('No native file');
      return await ipcRenderer.invoke(IPC.addDailyMedia, { ...input, paths });
    } catch {
      return {
        status: 'error',
        selectionId: null,
        media: [],
        problem: {
          code: 'daily_media_drop',
          message: `내 컴퓨터의 이미지·영상 파일을 최대 ${DAILY_MEDIA_LIMIT}개까지 끌어다 놓으세요.`,
        },
      };
    }
  },
  discardDailyMedia: (input) => ipcRenderer.invoke(IPC.discardDailyMedia, input),
  onDailyUpload: (listener) => {
    const callback = (_event: unknown, upload: DailyUpload | null) => listener(upload);
    ipcRenderer.on(DAILY_UPLOAD_PROGRESS, callback);
    return () => ipcRenderer.removeListener(DAILY_UPLOAD_PROGRESS, callback);
  },
  getPersonaImages: () => ipcRenderer.invoke(IPC.personaImages),
  getImageStudio: (input) => ipcRenderer.invoke(IPC.imageStudio, input),
  makePersonCandidate: (input) => ipcRenderer.invoke(IPC.makePersonCandidate, input),
  makePersonViews: (input) => ipcRenderer.invoke(IPC.makePersonViews, input),
  remakePersonView: (input) => ipcRenderer.invoke(IPC.remakePersonView, input),
  deletePersonCandidate: (input) => ipcRenderer.invoke(IPC.deletePersonCandidate, input),
  savePerson: (input) => ipcRenderer.invoke(IPC.savePerson, input),
  makePlaceCandidate: (input) => ipcRenderer.invoke(IPC.makePlaceCandidate, input),
  previewPlace: (input) => ipcRenderer.invoke(IPC.previewPlace, input),
  savePlace: (input) => ipcRenderer.invoke(IPC.savePlace, input),
  renamePlace: (input) => ipcRenderer.invoke(IPC.renamePlace, input),
  deletePlace: (input) => ipcRenderer.invoke(IPC.deletePlace, input),
  pickImagePhoto: (input) => ipcRenderer.invoke(IPC.pickImagePhoto, input),
  removeImagePhoto: (input) => ipcRenderer.invoke(IPC.removeImagePhoto, input),
  addImagePhoto: async ({ file, ...input }) => {
    try {
      const path = webUtils.getPathForFile(file);
      if (!path) throw new Error('No native file');
      return await ipcRenderer.invoke(IPC.addImagePhoto, { ...input, path });
    } catch {
      return {
        status: 'error',
        problem: {
          code: 'image_drop',
          message: '내 컴퓨터에 저장된 사진 1장을 끌어다 놓으세요.',
        },
      };
    }
  },
  makeImage: (input) => ipcRenderer.invoke(IPC.makeImage, input),
  changeImagePose: (input) => ipcRenderer.invoke(IPC.changeImagePose, input),
  saveImage: (input) => ipcRenderer.invoke(IPC.saveImage, input),
  pickImages: (input) => ipcRenderer.invoke(IPC.pickImages, input),
  addImages: async ({ files, ...input }) => {
    try {
      const paths = files.map((file) => webUtils.getPathForFile(file));
      if (paths.some((path) => !path)) throw new Error('No native file');
      return await ipcRenderer.invoke(IPC.addImages, { ...input, paths });
    } catch {
      return {
        status: 'error',
        problem: {
          code: 'image_drop',
          message: '내 컴퓨터에 저장된 이미지를 끌어다 놓으세요.',
        },
      };
    }
  },
  createImageDraft: (input) => ipcRenderer.invoke(IPC.createImageDraft, input),
  onImageStudio: (listener) => {
    const callback = (_event: unknown, studio: ImageStudioView) => listener(studio);
    ipcRenderer.on(IMAGE_STUDIO_CHANGED, callback);
    return () => ipcRenderer.removeListener(IMAGE_STUDIO_CHANGED, callback);
  },
  writeImageItems: (input) => ipcRenderer.invoke(IPC.writeImageItems, input),
  getMents: () => ipcRenderer.invoke(IPC.ments),
  saveMent: (input) => ipcRenderer.invoke(IPC.saveMent, input),
  deleteMent: (input) => ipcRenderer.invoke(IPC.deleteMent, input),
  signIn: (accountId, password) => ipcRenderer.invoke(IPC.signIn, accountId, password),
  signOut: () => ipcRenderer.invoke(IPC.signOut),
  changePassword: (currentPassword, newPassword) =>
    ipcRenderer.invoke(IPC.changePassword, currentPassword, newPassword),
  onAuthStateChanged: (listener) => {
    const callback = (_event: unknown, state: AppAuthState) => listener(state);
    ipcRenderer.on(AUTH_STATE_CHANGED, callback);
    return () => ipcRenderer.removeListener(AUTH_STATE_CHANGED, callback);
  },
  reportUpdateBlocked: (blocked) => ipcRenderer.invoke(IPC.reportUpdateBlocked, blocked),
  chatGptState: () => ipcRenderer.invoke(IPC.chatGptState),
  loginChatGpt: () => ipcRenderer.invoke(IPC.loginChatGpt),
  cancelChatGptLogin: () => ipcRenderer.invoke(IPC.cancelChatGptLogin),
  logoutChatGpt: () => ipcRenderer.invoke(IPC.logoutChatGpt),
  threadsState: () => ipcRenderer.invoke(IPC.threadsState),
  connectThreads: (input) => ipcRenderer.invoke(IPC.connectThreads, input),
  disconnectThreads: () => ipcRenderer.invoke(IPC.disconnectThreads),
  connectFileServer: (input) => ipcRenderer.invoke(IPC.connectFileServer, input),
  disconnectFileServer: () => ipcRenderer.invoke(IPC.disconnectFileServer),
  publishThreadsPost: (input) => ipcRenderer.invoke(IPC.publishThreadsPost, input),
  publishThreadsComment: (input) => ipcRenderer.invoke(IPC.publishThreadsComment, input),
  syncThreadsInsights: () => ipcRenderer.invoke(IPC.syncThreadsInsights),
  reconcileThreadsPublication: (input) =>
    ipcRenderer.invoke(IPC.reconcileThreadsPublication, input),
  capabilities: () => ipcRenderer.invoke(IPC.capabilities),
  getReleaseNotes: () => ipcRenderer.invoke(IPC.releaseNotes),
  markReleaseNotesSeen: () => ipcRenderer.invoke(IPC.releaseNotesSeen),
  current: () => ipcRenderer.invoke(IPC.current),
  chooseFolder: () => ipcRenderer.invoke(IPC.choose),
  refresh: () => ipcRenderer.invoke(IPC.refresh),
  downloadStatus: () => ipcRenderer.invoke(IPC.downloadStatus),
  prepareDownload: (account) => ipcRenderer.invoke(IPC.downloadPrepare, account),
  startDownload: () => ipcRenderer.invoke(IPC.downloadStart),
  resumeDownloads: () => ipcRenderer.invoke(IPC.downloadResume),
  recoverDownloads: () => ipcRenderer.invoke(IPC.downloadRecover),
  libraryRoot: () => ipcRenderer.invoke(IPC.libraryRoot),
  backupDatabase: () => ipcRenderer.invoke(IPC.backupDatabase),
  restoreDatabase: () => ipcRenderer.invoke(IPC.restoreDatabase),
  reconnectLibrary: () => ipcRenderer.invoke(IPC.reconnectLibrary),
  exportPost: (postKey) => ipcRenderer.invoke(IPC.exportPost, postKey),
  exportPostDraft: (input) => ipcRenderer.invoke(IPC.exportPostDraft, input),
  deletePostDraft: (input) => ipcRenderer.invoke(IPC.deletePostDraft, input),
  saveMediaEdit: (input) => ipcRenderer.invoke(IPC.saveMediaEdit, input),
  deleteMedia: (input) => ipcRenderer.invoke(IPC.deleteMedia, input),
  recoverDeletions: () => ipcRenderer.invoke(IPC.recoverDeletions),
  savePostComment: (input) => ipcRenderer.invoke(IPC.savePostComment, input),
  openPostLink: (input) => ipcRenderer.invoke(IPC.openPostLink, input),
  savePostDraft: (input) => ipcRenderer.invoke(IPC.savePostDraft, input),
  getDraftNote: (input) => ipcRenderer.invoke(IPC.draftNote, input),
  generatePostComment: (input) => ipcRenderer.invoke(IPC.generatePostComment, input),
  pickLocalPostMedia: () => ipcRenderer.invoke(IPC.pickLocalPostMedia),
  addLocalPostMedia: async (files, current) => {
    try {
      if (!Array.isArray(files) || files.length < 1 || files.length > 100)
        throw new Error('Invalid drop');
      // Only Electron can extract the native path from a real dropped File.
      // Never expose a renderer-callable path-string import or return these paths.
      const paths = files.map((file) => webUtils.getPathForFile(file));
      if (paths.some((path) => !path)) throw new Error('No native file');
      return await ipcRenderer.invoke(IPC.addLocalPostMedia, {
        paths,
        ...(current === undefined ? {} : { current }),
      });
    } catch {
      return {
        status: 'error',
        problem: {
          code: 'local_post_drop',
          message: '내 컴퓨터의 이미지·영상 파일을 최대 100개까지 끌어다 놓으세요.',
        },
      };
    }
  },
  createLocalPost: (input) => ipcRenderer.invoke(IPC.createLocalPost, input),
  discardLocalPostMedia: (selectionId) =>
    ipcRenderer.invoke(IPC.discardLocalPostMedia, selectionId),
  generateCaption: (input) => ipcRenderer.invoke(IPC.generateCaption, input),
  cancelCaption: () => ipcRenderer.invoke(IPC.cancelCaption),
  generateContent: (input) => ipcRenderer.invoke(IPC.generateContent, input),
  loadContent: (input) => ipcRenderer.invoke(IPC.loadContent, input),
  revealContent: (input) => ipcRenderer.invoke(IPC.revealContent, input),
  cancelContent: () => ipcRenderer.invoke(IPC.cancelContent),
  copyContentCaption: (input) => ipcRenderer.invoke(IPC.copyContentCaption, input),
};
contextBridge.exposeInMainWorld('threadsMedia', Object.freeze(api));
