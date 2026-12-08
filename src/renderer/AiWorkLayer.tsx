import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AI_LIMITS,
  AI_WORK_ENDS,
  type AiApiReason,
  type AiWorkAnswer,
  type AiWorkView,
} from '../shared/ai-work';
import { useToast } from './toast';
import './ai-work.css';

/** The sentence under the title. */
function explain({ kind, name, step }: AiWorkView): string {
  const image = kind === 'image';
  const limit = `5시간 한도를 ${AI_LIMITS[kind]}% 넘게`;
  const api = `API로 ${image ? '만듭니다' : '씁니다'}.`;
  const reasons: Record<AiApiReason, string> = {
    'five-hour': `${limit} 써서 `,
    week: '주간 한도를 다 써서 ',
    limit: '한도를 다 써서 ',
    asked: '',
  };
  switch (step.name) {
    case 'checking':
      return '구독 사용량을 확인하고 있습니다.';
    case 'subscription':
      return `${image ? '1분쯤 걸립니다.' : '잠시만 기다려 주세요.'}${step.used === null ? '' : ` ${limit} 쓰면 ${api}`}`;
    case 'api':
      return `${reasons[step.reason]}${api}${image ? '\n시간이 더 걸릴 수 있습니다.' : ' 잠시만 기다려 주세요.'}`;
    case 'login':
      return `로그인이 풀려 ${AI_WORK_ENDS[name].failed}.\n설정에서 다시 로그인해 주세요.`;
    case 'failed':
      return step.message;
  }
}

/** Covers every window while AI works (2026-12-08); only its own buttons end it. */
export function AiWorkDialog({ work, onSettings }: { work: AiWorkView; onSettings(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [cancelling, setCancelling] = useState(false);
  // Closed while still in the page, so that the focus goes back to the button pressed.
  useLayoutEffect(() => {
    const element = dialog.current;
    // Esc would close it on the second press, whatever `cancel` says.
    element?.setAttribute('closedby', 'none');
    element?.showModal();
    // Not on [취소], which a stray Space or Enter would press.
    element?.focus();
    return () => element?.close();
  }, []);
  const { kind, name, part, step } = work;
  const answer = (value: AiWorkAnswer) => void window.threadsMedia.answerAiWork(value);
  const title =
    step.name === 'login'
      ? 'ChatGPT 로그인이 필요합니다'
      : step.name === 'failed'
        ? AI_WORK_ENDS[name].failed
        : `${name} 중입니다${part ? ` (${part})` : ''}`;
  const asks = step.name === 'login' || step.name === 'failed';
  const way = step.name === 'api' ? ' is-api' : '';
  const used = step.name === 'subscription' || step.name === 'api' ? step.used : null;
  return (
    <dialog
      ref={dialog}
      className="ai-work"
      tabIndex={-1}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      // The second press of a double click would meet the button that comes up next.
      onClickCapture={(event) => {
        if (event.detail > 1) event.stopPropagation();
      }}
    >
      <div className="ai-work-card">
        {!asks && <span className={`ai-work-spinner${way}`} aria-hidden="true" />}
        <h3>{title}</h3>
        {(step.name === 'subscription' || step.name === 'api') && (
          <span className={`ai-work-way${way}`}>
            {step.name === 'api' ? 'API 사용 중' : '구독 요금제 사용 중'}
          </span>
        )}
        {used !== null && (
          <div className="ai-work-use">
            <div>
              <span>5시간 한도</span>
              <b>{Math.round(used)}% 사용</b>
            </div>
            <div className={`ai-work-bar${way}`}>
              <i style={{ width: `${Math.min(used, 100)}%` }} />
              <u style={{ left: `${AI_LIMITS[kind]}%` }} />
            </div>
          </div>
        )}
        <p role="status">{explain(work)}</p>
        <div className="ai-work-actions">
          {asks ? (
            <button type="button" onClick={() => answer('close')}>
              닫기
            </button>
          ) : (
            <button
              type="button"
              disabled={cancelling}
              onClick={() => {
                setCancelling(true);
                answer('cancel');
              }}
            >
              {cancelling ? '취소하는 중…' : '취소'}
            </button>
          )}
          {step.name === 'login' && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                answer('close');
                onSettings();
              }}
            >
              설정 열기
            </button>
          )}
          {step.name === 'failed' && (
            <>
              <button type="button" onClick={() => answer('api')}>
                API로 생성
              </button>
              <button type="button" className="primary" onClick={() => answer('retry')}>
                재시도
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** Shows what AI does now, and tells when it is done. */
export function AiWorkLayer({ onSettings }: { onSettings(): void }) {
  const notify = useToast();
  const [work, setWork] = useState<AiWorkView | null>(null);
  useEffect(
    () =>
      window.threadsMedia.onAiWork((event) => {
        setWork(event.work);
        if (event.notice) notify({ message: event.notice });
      }),
    [notify],
  );
  return work && <AiWorkDialog work={work} onSettings={onSettings} />;
}
