import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DailyAnswer, DailyPersona, DailyPost, DailyReplyThread } from '../shared/daily';
import { DailyRepliesDialog } from './DailyRepliesDialog';
import type { DailyState } from './use-daily';

const persona: DailyPersona = {
  id: 'persona',
  name: '아들맘',
  accountId: 'account',
  language: 'ko',
  description: '',
  createdAt: '2026-11-30T00:00:00.000Z',
};
const post: DailyPost = {
  id: 'post',
  personaId: persona.id,
  text: '오늘 산책',
  translation: null,
  topic: null,
  postKind: 'daily',
  media: [],
  createdAt: '2026-11-30T00:00:00.000Z',
  state: 'published',
  note: null,
  started: false,
  sentAt: '2026-11-30T01:00:00.000Z',
  replies: {
    fetchedAt: '2026-12-01T01:00:00.000Z',
    count: 1,
    fresh: 0,
    answers: { queued: 1, failed: 0, unknown: 0 },
  },
  autoRun: {
    runDate: '2026-12-01',
    kind: 'answer',
    status: 'answered',
    replyCount: 1,
    target: 1,
    answers: 1,
    posted: 0,
    reason: null,
    errorCode: null,
  },
};
const answer = (id: string, change: Partial<DailyAnswer>): DailyAnswer => ({
  id,
  replyThreadsId: '1',
  text: id,
  translation: null,
  state: 'queued',
  errorCode: null,
  postedBefore: false,
  ...change,
});
const thread: DailyReplyThread = {
  postId: post.id,
  fetchedAt: '2026-12-01T01:00:00.000Z',
  rootThreadsId: '900',
  replies: [
    {
      threadsId: '1',
      parentThreadsId: '900',
      username: 'someone',
      text: '귀여워요',
      translation: null,
      mediaType: 'TEXT_POST',
      hasLink: true,
      ownedByMe: false,
      postedAt: '2026-12-01T00:30:00.000Z',
    },
    {
      threadsId: '2',
      parentThreadsId: '1',
      username: 'me',
      text: '고마워요',
      translation: null,
      mediaType: 'TEXT_POST',
      hasLink: true,
      ownedByMe: true,
      postedAt: '2026-12-01T00:40:00.000Z',
      auto: true,
    },
  ],
  answers: [answer('AI 답글', { auto: true }), answer('직원 초안', { state: 'draft' })],
};
const daily = {
  replies: thread,
  translatingRepliesPostId: null,
  loaded: true,
  busy: false,
  writing: false,
  composing: false,
} as unknown as DailyState;

it('shows every answer of a reply with the AI mark, and the latest run at the head (2026-12-01)', () => {
  const html = renderToStaticMarkup(
    createElement(DailyRepliesDialog, {
      post,
      persona,
      daily,
      account: '@son_mom',
      sendBlock: null,
      onClose: vi.fn(),
    }),
  );
  expect(html).toContain(
    '최근 자동 처리: 12. 1. 댓글 1개 · 목표 1개 · 자동 답글 0/1개 올림 · 휴대폰이 올리는 중',
  );
  expect(html.indexOf('AI 답글</p>')).toBeGreaterThan(-1);
  expect(html.indexOf('직원 초안</p>')).toBeGreaterThan(html.indexOf('AI 답글</p>'));
  // One mark on the AI answer, one on the stored reply it became.
  expect(html.match(/daily-reply-tag is-auto">자동</g)).toHaveLength(2);
  expect(html).not.toContain('답글 쓰기');
});
it('shows an answer whose reply fell out of the newest 500 at the end, still cancellable (2026-12-01)', () => {
  const answers = [
    answer('실패한 AI 답글', { replyThreadsId: '5', state: 'failed', auto: true }),
    answer('옛 초안', { replyThreadsId: '6', state: 'draft' }),
  ];
  const html = renderToStaticMarkup(
    createElement(DailyRepliesDialog, {
      post,
      persona,
      daily: { ...daily, replies: { ...thread, answers } } as DailyState,
      account: '@son_mom',
      sendBlock: null,
      onClose: vi.fn(),
    }),
  );
  const section = html.slice(html.indexOf('이전 댓글에 단 답글'));
  expect(html.indexOf('이전 댓글에 단 답글')).toBeGreaterThan(html.indexOf('귀여워요'));
  expect(section).toContain('실패한 AI 답글</p>');
  expect(section).toContain('보내기 취소');
  // A draft keeps 삭제; its reply is not listed, so it cannot be edited here.
  expect(section).toContain('옛 초안</p>');
  expect(section).toContain('삭제');
  expect(section).not.toContain('수정');
  // The listed reply has no answer now, so it may be answered again.
  expect(html).toContain('답글 쓰기');
});
