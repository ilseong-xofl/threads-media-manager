import { describe, expect, it, vi } from 'vitest';
import type { DailyRepliesResult, DailyResult, DailyView } from '../shared/daily';
import { createDailyController } from './use-daily';

const view = (name: string, generatingPersonaId: string | null = null): DailyView => ({
  personas: [
    { id: name, name, accountId: 'a', language: 'ko', description: '', createdAt: '2026-11-17' },
  ],
  posts: [],
  generatingPersonaId,
  translatingPostId: null,
  translatingRepliesPostId: null,
  unsyncedPersonas: 0,
  mediaReady: true,
});
const ok = (name: string): DailyResult => ({ status: 'ok', view: view(name), problem: null });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function setup() {
  const api = {
    getDaily: vi.fn().mockResolvedValue(ok('read')),
    saveDailyPersona: vi.fn().mockResolvedValue(ok('saved')),
    deleteDailyPersona: vi.fn().mockResolvedValue(ok('deleted')),
    setDailyPersonaMode: vi.fn().mockResolvedValue(ok('mode')),
    generateDailyPosts: vi.fn().mockResolvedValue(ok('generated')),
    addDailyPost: vi.fn().mockResolvedValue(ok('added')),
    saveDailyPost: vi.fn().mockResolvedValue(ok('post')),
    translateDailyPost: vi.fn().mockResolvedValue(ok('translated')),
    deleteDailyPost: vi.fn().mockResolvedValue(ok('post-deleted')),
    sendDailyPost: vi.fn().mockResolvedValue(ok('sent')),
    cancelDailySend: vi.fn().mockResolvedValue(ok('cancelled')),
    getDailyReplies: vi.fn(),
    translateDailyReplies: vi.fn(),
    openDailyReplyLink: vi.fn().mockResolvedValue({ status: 'ok', problem: null }),
    addDailyAnswer: vi.fn(),
    saveDailyAnswer: vi.fn(),
    deleteDailyAnswer: vi.fn(),
    sendDailyAnswers: vi.fn(),
    cancelDailyAnswer: vi.fn(),
    writeDailyCaption: vi.fn(),
    writeImageItems: vi.fn(),
    createImageDraft: vi.fn(),
  };
  const effects = { notify: vi.fn() };
  return { api, effects, controller: createDailyController(api, effects) };
}
const shownName = (controller: ReturnType<typeof setup>['controller']) =>
  controller.getSnapshot().view.personas[0]?.name;
async function settle() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

describe('daily board requests', () => {
  it('calls nothing while disabled and reads once enabled', async () => {
    const { api, controller } = setup();
    expect(await controller.send('post-1')).toBe(false);
    expect(await controller.refresh()).toBe(false);
    expect(api.sendDailyPost).not.toHaveBeenCalled();
    controller.setEnabled(true);
    await settle();
    expect(api.getDaily).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ loaded: true, busy: false });
    expect(shownName(controller)).toBe('read');
  });

  it('shows an error result’s problem as a toast and still applies its view', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await settle();
    api.sendDailyPost.mockResolvedValueOnce({
      status: 'error',
      view: view('after-error'),
      problem: { code: 'SEND_FAILED', message: '서버에 보내지 못했습니다.' },
    });
    expect(await controller.send('post-1')).toBe(false);
    expect(effects.notify).toHaveBeenCalledWith('서버에 보내지 못했습니다.', true);
    expect(shownName(controller)).toBe('after-error');
  });

  it('passes cancel input unchanged, including the confirmed abandon flag', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    await controller.cancel({ postId: 'post-1' });
    await controller.cancel({ postId: 'post-2', abandon: true });
    expect(api.cancelDailySend.mock.calls).toEqual([
      [{ postId: 'post-1' }],
      [{ postId: 'post-2', abandon: true }],
    ]);
  });

  it('writes the Korean rendering again after a post in another language is edited', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const edited = (language: 'ko' | 'en', translation: string | null): DailyResult => ({
      status: 'ok',
      problem: null,
      view: {
        ...view('post'),
        personas: [{ ...view('post').personas[0], id: 'p1', language }],
        posts: [
          {
            id: 'post-1',
            personaId: 'p1',
            text: 'Edited',
            translation,
            topic: null,
            postKind: 'daily',
            media: [],
            createdAt: '2026-11-17',
            state: 'draft',
            note: null,
            started: false,
            sentAt: null,
            replies: null,
            autoRun: null,
          },
        ],
      },
    });
    // Unchanged text keeps its rendering, and a Korean persona never has one.
    api.saveDailyPost.mockResolvedValueOnce(edited('en', '고친 글'));
    expect(await controller.savePost('post-1', 'Edited')).toBe(true);
    api.saveDailyPost.mockResolvedValueOnce(edited('ko', null));
    expect(await controller.savePost('post-1', '고침', '#Mom Threads')).toBe(true);
    expect(api.saveDailyPost).toHaveBeenLastCalledWith({
      postId: 'post-1',
      text: '고침',
      topic: '#Mom Threads',
    });
    await settle();
    expect(api.translateDailyPost).not.toHaveBeenCalled();
    const translated = deferred<DailyResult>();
    api.translateDailyPost.mockReturnValueOnce(translated.promise);
    api.saveDailyPost.mockResolvedValueOnce(edited('en', null));
    expect(await controller.savePost('post-1', 'Edited')).toBe(true);
    expect(api.translateDailyPost).toHaveBeenCalledExactlyOnceWith({ postId: 'post-1' });
    expect(controller.getSnapshot()).toMatchObject({ busy: false, translating: 'post-1' });
    // ChatGPT writes one thing at a time.
    expect(await controller.generate('p1')).toBe(false);
    translated.resolve(edited('en', '고친 글'));
    await settle();
    expect(controller.getSnapshot().translating).toBeNull();
    expect(controller.getSnapshot().view.posts[0].translation).toBe('고친 글');
    // A post written by hand in the persona's language gets its rendering the same way.
    controller.setEnabled(false);
    controller.setEnabled(true);
    await settle();
    api.translateDailyPost.mockClear();
    api.addDailyPost.mockResolvedValueOnce(edited('en', null));
    // The topic goes as typed; without one (the Korean draft below) the key is left out.
    expect(await controller.addPost('p1', 'Edited', false, '#Mom Threads')).toBe(true);
    expect(api.addDailyPost).toHaveBeenLastCalledWith({
      personaId: 'p1',
      text: 'Edited',
      fromKorean: false,
      topic: '#Mom Threads',
    });
    expect(api.translateDailyPost).toHaveBeenCalledExactlyOnceWith({ postId: 'post-1' });
    await settle();
  });
  it('sends the attachments in order with the dialog’s selection', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    await controller.addPost('p1', '', false, '', ['m2', 'm1'], 's1');
    expect(api.addDailyPost).toHaveBeenLastCalledWith({
      personaId: 'p1',
      text: '',
      fromKorean: false,
      media: ['m2', 'm1'],
      selectionId: 's1',
    });
    // An edit sends its list even when emptied; without new files there is no selection.
    await controller.savePost('post-1', '본문', '', []);
    expect(api.saveDailyPost).toHaveBeenLastCalledWith({
      postId: 'post-1',
      text: '본문',
      topic: '',
      media: [],
    });
    // The dialog's 글 종류 goes with both (2026-11-30).
    await controller.addPost('p1', '광고', false, '', [], null, 'ad');
    expect(api.addDailyPost).toHaveBeenLastCalledWith({
      personaId: 'p1',
      text: '광고',
      fromKorean: false,
      postKind: 'ad',
    });
    await controller.savePost('post-1', '본문', undefined, undefined, null, 'daily');
    expect(api.saveDailyPost).toHaveBeenLastCalledWith({
      postId: 'post-1',
      text: '본문',
      postKind: 'daily',
    });
  });
  it('has a Korean draft written in the persona language as one long call', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const composed = deferred<DailyResult>();
    api.addDailyPost.mockReturnValueOnce(composed.promise);
    const adding = controller.addPost('p1', '한국어로 쓴 글', true);
    expect(controller.getSnapshot()).toMatchObject({ busy: false, composing: true });
    expect(await controller.generate('p1')).toBe(false);
    expect(await controller.addPost('p1', '또 다른 글', true)).toBe(false);
    composed.resolve(ok('added'));
    expect(await adding).toBe(true);
    expect(controller.getSnapshot().composing).toBe(false);
    expect(api.addDailyPost).toHaveBeenCalledExactlyOnceWith({
      personaId: 'p1',
      text: '한국어로 쓴 글',
      fromKorean: true,
    });
    expect(api.translateDailyPost).not.toHaveBeenCalled();
  });
  it('runs one change at a time but lets the board change while posts are generated', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const generated = deferred<DailyResult>();
    api.generateDailyPosts.mockReturnValueOnce(generated.promise);
    const generating = controller.generate('p1');
    expect(controller.getSnapshot().generating).toBe('p1');
    expect(await controller.generate('p2')).toBe(false);
    const sent = deferred<DailyResult>();
    api.sendDailyPost.mockReturnValueOnce(sent.promise);
    const sending = controller.send('post-1');
    expect(controller.getSnapshot().busy).toBe(true);
    expect(await controller.deletePost('post-2')).toBe(false);
    sent.resolve(ok('sent'));
    expect(await sending).toBe(true);
    generated.resolve(ok('generated'));
    expect(await generating).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ busy: false, generating: null });
    expect(shownName(controller)).toBe('generated');
    expect(api.generateDailyPosts).toHaveBeenCalledOnce();
    expect(api.deleteDailyPost).not.toHaveBeenCalled();
  });

  it('drops a read that a finished change overtook', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const read = deferred<DailyResult>();
    api.getDaily.mockReturnValueOnce(read.promise);
    const reading = controller.refresh();
    await controller.savePost('post-1', '본문');
    read.resolve(ok('stale-read'));
    expect(await reading).toBe(false);
    expect(shownName(controller)).toBe('post');
  });

  it('reads again once after refresh requests that arrived during a read', async () => {
    const { api, controller } = setup();
    const read = deferred<DailyResult>();
    api.getDaily.mockReturnValueOnce(read.promise);
    controller.setEnabled(true);
    await controller.refresh();
    await controller.refresh();
    read.resolve(ok('first'));
    await settle();
    expect(api.getDaily).toHaveBeenCalledTimes(2);
    expect(shownName(controller)).toBe('read');
  });

  it('ignores a result from before re-enabling and reads the current state instead', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const generated = deferred<DailyResult>();
    api.generateDailyPosts.mockReturnValueOnce(generated.promise);
    const generating = controller.generate('p1');
    controller.setEnabled(false);
    controller.setEnabled(true);
    await settle();
    api.getDaily.mockResolvedValue(ok('fresh'));
    generated.resolve(ok('late'));
    expect(await generating).toBe(false);
    await settle();
    expect(shownName(controller)).toBe('fresh');
    expect(controller.getSnapshot().generating).toBeNull();
  });

  it('reports a lost answer and reads the board again', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await settle();
    api.sendDailyPost.mockRejectedValueOnce(new Error('IPC failed'));
    api.getDaily.mockResolvedValue(ok('after-loss'));
    expect(await controller.send('post-1')).toBe(false);
    await settle();
    expect(effects.notify).toHaveBeenCalledWith(
      expect.stringContaining('확인하지 못했습니다'),
      true,
    );
    expect(api.getDaily).toHaveBeenCalledTimes(2);
    expect(shownName(controller)).toBe('after-loss');
  });
});

describe('persona mode badge (2026-11-27)', () => {
  it('shows a pressed mode at once and keeps it, whatever view another call returns', async () => {
    const { api, controller } = setup();
    expect(await controller.setMode('read', 'image')).toBe(false);
    expect(api.setDailyPersonaMode).not.toHaveBeenCalled();
    controller.setEnabled(true);
    await settle();
    const sent = deferred<DailyResult>();
    api.sendDailyPost.mockReturnValueOnce(sent.promise);
    const sending = controller.send('post-1');
    const saved = deferred<DailyResult>();
    api.setDailyPersonaMode.mockReturnValueOnce(saved.promise);
    const pressing = controller.setMode('read', 'image');
    expect(controller.getSnapshot().modes).toEqual({ read: 'image' });
    expect(api.setDailyPersonaMode).toHaveBeenCalledWith({ personaId: 'read', mode: 'image' });
    saved.resolve(ok('mode-view'));
    expect(await pressing).toBe(true);
    // The save changes no view and holds nothing: the send is still the one change running.
    expect(shownName(controller)).toBe('read');
    expect(controller.getSnapshot().busy).toBe(true);
    // The send's view was built without the mode; the press still shows.
    sent.resolve(ok('sent'));
    expect(await sending).toBe(true);
    expect(shownName(controller)).toBe('sent');
    expect(controller.getSnapshot().modes).toEqual({ read: 'image' });
    controller.setEnabled(false);
    expect(controller.getSnapshot().modes).toEqual({});
  });

  it('saves one persona one press at a time and ends with the last press', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const first = deferred<DailyResult>();
    api.setDailyPersonaMode.mockReturnValueOnce(first.promise);
    const pressing = controller.setMode('read', 'image');
    for (const mode of ['text', 'image', 'text'] as const)
      expect(await controller.setMode('read', mode)).toBe(true);
    expect(controller.getSnapshot().modes).toEqual({ read: 'text' });
    // Another persona does not wait for this one.
    expect(await controller.setMode('other', 'image')).toBe(true);
    expect(api.setDailyPersonaMode.mock.calls).toEqual([
      [{ personaId: 'read', mode: 'image' }],
      [{ personaId: 'other', mode: 'image' }],
    ]);
    first.resolve(ok('read'));
    expect(await pressing).toBe(true);
    expect(api.setDailyPersonaMode.mock.calls.slice(2)).toEqual([
      [{ personaId: 'read', mode: 'text' }],
    ]);
    expect(controller.getSnapshot().modes).toEqual({ read: 'text', other: 'image' });
  });

  it('shows the stored mode again, says why and reads the board when a save fails', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await settle();
    api.setDailyPersonaMode.mockResolvedValueOnce({
      status: 'error',
      view: view('refused'),
      problem: { code: 'daily_busy', message: '글 생성이 끝난 뒤 모드를 바꾸세요.' },
    });
    api.getDaily.mockResolvedValue(ok('stored'));
    expect(await controller.setMode('read', 'image')).toBe(false);
    expect(controller.getSnapshot().modes).toEqual({});
    expect(effects.notify).toHaveBeenCalledWith('글 생성이 끝난 뒤 모드를 바꾸세요.', true);
    await settle();
    expect(shownName(controller)).toBe('stored');
    // A save that gets no answer says so too.
    api.setDailyPersonaMode.mockRejectedValueOnce(new Error('IPC failed'));
    expect(await controller.setMode('read', 'image')).toBe(false);
    expect(controller.getSnapshot().modes).toEqual({});
    expect(effects.notify).toHaveBeenLastCalledWith(
      '모드를 저장하지 못했습니다. 다시 눌러 주세요.',
      true,
    );
  });

  it('keeps a board read that a mode save finished during', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    await settle();
    const read = deferred<DailyResult>();
    api.getDaily.mockReturnValueOnce(read.promise);
    const reading = controller.refresh();
    expect(await controller.setMode('read', 'image')).toBe(true);
    read.resolve(ok('synced'));
    expect(await reading).toBe(true);
    expect(shownName(controller)).toBe('synced');
  });
});

describe('daily replies window', () => {
  const thread = (postId: string, translation: string | null = null) => ({
    postId,
    fetchedAt: '2026-11-21T05:02:11.000Z',
    rootThreadsId: '900',
    replies: [
      {
        threadsId: '1',
        parentThreadsId: '900',
        username: 'someone',
        text: 'Cute!',
        translation,
        mediaType: 'TEXT_POST',
        hasLink: true,
        ownedByMe: false,
        postedAt: '2026-11-21T05:00:00.000Z',
      },
    ],
    answers: [],
  });
  const read = (postId: string, translation: string | null = null): DailyRepliesResult => ({
    ...ok('read'),
    thread: thread(postId, translation),
  });
  it('shows the replies of the window that is open and ignores a late answer for another', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await settle();
    const first = deferred<DailyRepliesResult>();
    api.getDailyReplies.mockReturnValueOnce(first.promise).mockResolvedValueOnce(read('post-2'));
    const opening = controller.openReplies('post-1');
    expect(controller.getSnapshot().replies).toBeNull();
    expect(await controller.openReplies('post-2')).toBe(true);
    first.resolve(read('post-1'));
    await opening;
    expect(controller.getSnapshot().replies?.postId).toBe('post-2');
    controller.closeReplies();
    expect(controller.getSnapshot().replies).toBeNull();
    api.getDailyReplies.mockRejectedValueOnce(new Error('IPC failed'));
    expect(await controller.openReplies('post-3')).toBe(false);
    expect(effects.notify).toHaveBeenCalledWith(expect.stringContaining('댓글'), true);
    expect(api.getDailyReplies.mock.calls).toEqual([
      [{ postId: 'post-1' }],
      [{ postId: 'post-2' }],
      [{ postId: 'post-3' }],
    ]);
  });
  it('writes replies in Korean as the one ChatGPT call, and keeps the shown replies when it fails', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await settle();
    api.getDailyReplies.mockResolvedValueOnce(read('post-1'));
    await controller.openReplies('post-1');
    const translated = deferred<DailyRepliesResult>();
    api.translateDailyReplies.mockReturnValueOnce(translated.promise);
    const translating = controller.translateReplies('post-1');
    expect(controller.getSnapshot().translatingReplies).toBe('post-1');
    expect(await controller.generate('p1')).toBe(false);
    expect(api.generateDailyPosts).not.toHaveBeenCalled();
    translated.resolve(read('post-1', '귀엽다'));
    expect(await translating).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ translatingReplies: null });
    expect(controller.getSnapshot().replies?.replies[0].translation).toBe('귀엽다');
    api.translateDailyReplies.mockResolvedValueOnce({
      ...ok('failed'),
      status: 'error',
      problem: { code: 'daily_generation', message: '한국어 뜻을 생성하지 못했습니다.' },
      thread: null,
    });
    expect(await controller.translateReplies('post-1')).toBe(false);
    expect(effects.notify).toHaveBeenLastCalledWith('한국어 뜻을 생성하지 못했습니다.', true);
    expect(controller.getSnapshot().replies?.replies[0].translation).toBe('귀엽다');
  });
  it('shows the answers an answer call returns, also when the call failed', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await settle();
    api.getDailyReplies.mockResolvedValueOnce(read('post-1'));
    await controller.openReplies('post-1');
    const answer = {
      id: 'a1',
      replyThreadsId: '1',
      text: 'Hi',
      translation: null,
      state: 'unconfirmed' as const,
      errorCode: null,
      postedBefore: false,
    };
    api.sendDailyAnswers.mockResolvedValueOnce({
      ...ok('lost'),
      status: 'error',
      problem: { code: 'SERVICE_UNAVAILABLE', message: '서비스에 연결할 수 없습니다.' },
      thread: { ...thread('post-1'), answers: [answer] },
    });
    expect(await controller.sendAnswers('post-1', ['a1'])).toBe(false);
    expect(api.sendDailyAnswers).toHaveBeenCalledWith({ postId: 'post-1', answerIds: ['a1'] });
    expect(controller.getSnapshot().replies?.answers).toEqual([answer]);
    expect(effects.notify).toHaveBeenLastCalledWith('서비스에 연결할 수 없습니다.', true);
  });
  it('opens a reply on Threads by its ids and says so when it cannot', async () => {
    const { api, controller, effects } = setup();
    controller.setEnabled(true);
    await controller.openReplyLink('post-1', '1');
    expect(api.openDailyReplyLink).toHaveBeenCalledWith({ postId: 'post-1', threadsId: '1' });
    expect(effects.notify).not.toHaveBeenCalled();
    api.openDailyReplyLink.mockResolvedValueOnce({
      status: 'error',
      problem: { code: 'link_invalid', message: 'Threads 링크를 열 수 없습니다.' },
    });
    await controller.openReplyLink('post-1', '2');
    expect(effects.notify).toHaveBeenCalledWith('Threads 링크를 열 수 없습니다.', true);
  });

  it('returns the items ChatGPT wrote, holding other ChatGPT calls meanwhile', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    const answer = deferred<DailyResult & { items?: Record<string, string> }>();
    api.writeImageItems.mockReturnValueOnce(answer.promise);
    const writing = controller.writeItems('persona', 'place');
    expect(controller.getSnapshot().describing).toBe('persona:place');
    expect(await controller.generate('persona')).toBe(false);
    answer.resolve({ ...ok('written'), items: { place: '현관문 앞' } });
    expect(await writing).toEqual({ place: '현관문 앞' });
    expect(api.writeImageItems).toHaveBeenCalledWith({ personaId: 'persona', kind: 'place' });
    expect(controller.getSnapshot().describing).toBeNull();
    api.writeImageItems.mockRejectedValueOnce(new Error('gone'));
    expect(await controller.writeItems('persona', 'image', 'air')).toBeNull();
    expect(api.writeImageItems).toHaveBeenLastCalledWith({
      personaId: 'persona',
      kind: 'image',
      shot: 'air',
    });
  });

  it('sends the Korean of a caption with the text, and the AI mark only when it is on', async () => {
    const { api, controller } = setup();
    controller.setEnabled(true);
    const caption = { text: 'cold', translation: '춥다' };
    api.writeDailyCaption.mockResolvedValueOnce({ ...ok('written'), caption });
    expect(await controller.writeCaption('post', ['a'], null)).toEqual(caption);
    expect(api.writeDailyCaption).toHaveBeenCalledWith({ postId: 'post', media: ['a'] });
    api.saveDailyPost.mockResolvedValue(ok('saved'));
    await controller.savePost('post', 'cold', undefined, undefined, null, undefined, '춥다');
    expect(api.saveDailyPost).toHaveBeenCalledWith({
      postId: 'post',
      text: 'cold',
      translation: '춥다',
    });
    api.sendDailyPost.mockResolvedValue(ok('sent'));
    await controller.send('post', true);
    await controller.send('post');
    expect(api.sendDailyPost.mock.calls).toEqual([
      [{ postId: 'post', madeWithAi: true }],
      [{ postId: 'post' }],
    ]);
  });
});
