import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC } from '../shared/contracts';
import { mobilePublicationBlocks } from './publication-work-gate';

describe('publication and local mutation barrier', () => {
  it('allows simultaneous account/history reads but blocks account mutations, file edits and restores', () => {
    for (const read of [
      IPC.mobilePublications,
      IPC.managedThreadsAccounts,
      IPC.current,
      IPC.daily,
      IPC.dailyReplies,
      IPC.openDailyReplyLink,
      IPC.draftNote,
    ])
      expect(mobilePublicationBlocks(read, true)).toBe(false);
    for (const mutation of [
      IPC.deleteManagedThreadsAccount,
      IPC.replaceManagedThreadsToken,
      IPC.recheckManagedThreadsAccount,
      IPC.refreshManagedThreadsToken,
      IPC.saveMediaEdit,
      IPC.deleteMedia,
      IPC.restoreDatabase,
      IPC.deletePostDraft,
      IPC.sendDailyPost,
      IPC.cancelDailySend,
      IPC.generateDailyPosts,
      IPC.generatePostComment,
      IPC.translateDailyPost,
      IPC.translateDailyReplies,
      IPC.addDailyPost,
      IPC.saveDailyPersona,
      IPC.addDailyAnswer,
      IPC.saveDailyAnswer,
      IPC.deleteDailyAnswer,
      IPC.sendDailyAnswers,
      IPC.cancelDailyAnswer,
    ])
      expect(mobilePublicationBlocks(mutation, true)).toBe(true);
  });
  it('lets the ment catalog work during a send: it touches no publication or local file', () => {
    for (const channel of [IPC.ments, IPC.saveMent, IPC.deleteMent])
      expect(mobilePublicationBlocks(channel, true)).toBe(false);
  });
  it('lets a persona’s images be made during a send, but not what ChatGPT writes for them', () => {
    for (const channel of [IPC.personaImages, IPC.makePersonCandidate, IPC.savePlace])
      expect(mobilePublicationBlocks(channel, true)).toBe(false);
    expect(mobilePublicationBlocks(IPC.writeImageItems, true)).toBe(true);
  });
  it('lets a daily persona’s mode be kept during a send: no send touches it', () => {
    expect(mobilePublicationBlocks(IPC.setDailyPersonaMode, true)).toBe(false);
  });
  it.each([IPC.saveMediaEdit, IPC.deleteMedia, IPC.restoreDatabase])(
    'rechecks %s after a shared initialization barrier',
    async (channel) => {
      let active = false;
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const admitted = (async () => {
        if (mobilePublicationBlocks(channel, active)) return false;
        await barrier;
        return !mobilePublicationBlocks(channel, active);
      })();
      active = true;
      release();
      expect(await admitted).toBe(false);
      const main = await readFile(join(process.cwd(), 'src/main/index.ts'), 'utf8');
      expect(
        main.match(/mobilePublicationBlocks\(channel, mobilePublications.active\)/g),
      ).toHaveLength(2);
      expect(main.indexOf('await initializeLibrary();')).toBeGreaterThan(
        main.indexOf('mobilePublicationBlocks(channel, mobilePublications.active)'),
      );
      expect(
        main.lastIndexOf('mobilePublicationBlocks(channel, mobilePublications.active)'),
      ).toBeGreaterThan(main.indexOf('await initializeLibrary();'));
      expect(main).toContain('managedAccountMutations > 0');
    },
  );
});
