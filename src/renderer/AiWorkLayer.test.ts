import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AiWorkStep, AiWorkView } from '../shared/ai-work';
import { AiWorkDialog } from './AiWorkLayer';

const render = (step: AiWorkStep, work: Partial<AiWorkView> = {}) =>
  renderToStaticMarkup(
    createElement(AiWorkDialog, {
      work: { kind: 'image', name: '이미지 생성', step, ...work },
      onSettings: vi.fn(),
    }),
  );
const text = { kind: 'text', name: '글 생성' } as const;
const said = (html: string) => html.match(/<p[^>]*>([^<]*)/)![1];
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([^<]*)/g)].map(([, name]) => name);

it('says what is used, and when the API takes over', () => {
  const image = render({ name: 'subscription', used: 32 }, { part: '1/2' });
  for (const part of [
    '<h3>이미지 생성 중입니다 (1/2)</h3>',
    '구독 요금제 사용 중',
    '32% 사용',
    'width:32%',
    'left:50%',
  ])
    expect(image).toContain(part);
  expect(said(image)).toBe('1분쯤 걸립니다. 5시간 한도를 50% 넘게 쓰면 API로 만듭니다.');
  expect(buttons(image)).toEqual(['취소']);
  const post = render({ name: 'subscription', used: 38 }, text);
  expect(said(post)).toBe('잠시만 기다려 주세요. 5시간 한도를 80% 넘게 쓰면 API로 씁니다.');
  expect(post).toContain('left:80%');
  // Without a 5-hour limit there is neither a bar nor a word about it.
  const unknown = render({ name: 'subscription', used: null });
  expect([said(unknown), unknown.includes('5시간')]).toEqual(['1분쯤 걸립니다.', false]);
  const checking = render({ name: 'checking' });
  expect(said(checking)).toBe('구독 사용량을 확인하고 있습니다.');
  expect(checking).not.toContain('사용 중<');
});

it('says why the API is used', () => {
  const api = (reason: 'five-hour' | 'week' | 'limit' | 'asked', work?: Partial<AiWorkView>) =>
    said(render({ name: 'api', used: 56, reason }, work));
  const longer = '\n시간이 더 걸릴 수 있습니다.';
  expect(api('five-hour')).toBe(`5시간 한도를 50% 넘게 써서 API로 만듭니다.${longer}`);
  expect(api('week')).toBe(`주간 한도를 다 써서 API로 만듭니다.${longer}`);
  expect(api('asked')).toBe(`API로 만듭니다.${longer}`);
  expect(api('five-hour', text)).toBe(
    '5시간 한도를 80% 넘게 써서 API로 씁니다. 잠시만 기다려 주세요.',
  );
  expect(render({ name: 'api', used: 56, reason: 'week' })).toContain('API 사용 중');
});

it('offers only what can be done after a failure', () => {
  const login = render({ name: 'login' });
  expect(login).toContain('<h3>ChatGPT 로그인이 필요합니다</h3>');
  expect(said(login)).toBe(
    '로그인이 풀려 이미지를 만들지 못했습니다.\n설정에서 다시 로그인해 주세요.',
  );
  expect(buttons(login)).toEqual(['닫기', '설정 열기']);
  const failed = render({ name: 'failed', message: 'ChatGPT에서 응답을 받지 못했습니다.' });
  expect(failed).toContain('<h3>이미지를 만들지 못했습니다</h3>');
  expect(buttons(failed)).toEqual(['닫기', 'API로 생성', '재시도']);
  for (const html of [login, failed]) expect(html).not.toContain('ai-work-spinner');
});
