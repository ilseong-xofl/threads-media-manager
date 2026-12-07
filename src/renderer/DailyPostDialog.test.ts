import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DailyPersona, DailyPost, DailyReply } from '../shared/daily';
import { DailyPostDialog } from './DailyPostDialog';

const persona: DailyPersona = {
  id: 'persona',
  name: '아들맘',
  accountId: 'account',
  language: 'ko',
  description: '',
  createdAt: '2026-11-30T00:00:00.000Z',
};
const render = (
  post: (Pick<DailyPost, 'text' | 'translation'> & Partial<Pick<DailyPost, 'postKind'>>) | null,
  replyTo?: DailyReply,
) =>
  renderToStaticMarkup(
    createElement(DailyPostDialog, {
      post,
      persona,
      busy: false,
      replyTo,
      onSave: vi.fn(),
      onClose: vi.fn(),
    }),
  );
const selected = (label: string) =>
  new RegExp(`<button type="button" aria-pressed="true" class="is-active">${label}</button>`);

it('starts a post written by hand as daily under 글 종류 at the top (2026-11-30)', () => {
  const html = render(null);
  expect(html).toContain('role="group" aria-label="글 종류"');
  expect(html).not.toContain('role="tab"');
  expect(html).toContain('aria-pressed="false" class="">광고</button>');
  expect(html).toMatch(selected('일상'));
  expect(html).toContain('일상 글은 댓글에 AI 답글이 자동으로 달립니다.');
  // Above the attachments, the first part of the window before.
  expect(html.indexOf('글 종류')).toBeLessThan(html.indexOf('이미지·영상'));
});

it('opens a draft on its own kind', () => {
  const html = render({ text: '광고 글', translation: null, postKind: 'ad' });
  expect(html).toMatch(selected('광고'));
  expect(html).toContain('광고 글은 AI 답글을 작성하지 않습니다.');
  expect(render({ text: '예전 글', translation: null })).toMatch(selected('일상'));
});

it('keeps an image post what it is, with its topic (2026-12-07)', () => {
  const html = render({ text: '', translation: null, postKind: 'image' });
  expect(html).not.toContain('글 종류');
  expect(html).toContain('토픽');
});

it('offers a caption only for a draft with an image (2026-12-07)', () => {
  const file = (kind: 'image' | 'video') => ({ id: kind, kind, name: kind, url: kind });
  const html = (media: ReturnType<typeof file>[], onCaption?: () => Promise<null>) =>
    renderToStaticMarkup(
      createElement(DailyPostDialog, {
        post: { text: '', translation: null, media },
        persona,
        busy: false,
        mediaReady: true,
        onCaption,
        onSave: vi.fn(),
        onClose: vi.fn(),
      }),
    );
  const write = async () => null;
  expect(html([file('video'), file('image')], write)).toContain('캡션 만들기');
  expect(html([file('video')], write)).not.toContain('캡션 만들기');
  expect(html([file('image')])).not.toContain('캡션 만들기');
});

it('has no 글 종류 in an answer window', () => {
  const reply: DailyReply = {
    threadsId: '1',
    parentThreadsId: '0',
    username: 'someone',
    text: '귀여워요',
    translation: null,
    mediaType: 'TEXT_POST',
    hasLink: true,
    ownedByMe: false,
    postedAt: '2026-11-30T00:00:00.000Z',
  };
  expect(render(null, reply)).not.toContain('글 종류');
});
