import type { AgentName, NodeKind, RunStatus, StepStatus, ThreadStatus } from '@aflow/core';

import { getAppLocale, ui } from './i18n.ts';

// Keep stable keys and enumerate in the original order. Read the current label at render time.
function labels<K extends string>(source: Record<K, string>): Record<K, string> {
  const result = {} as Record<K, string>;
  for (const key of Object.keys(source) as K[]) {
    Object.defineProperty(result, key, { enumerable: true, get: () => ui(source[key]) });
  }
  return result;
}

export const kindLabels: Record<NodeKind, string> = labels({
  start: '시작', end: '끝', agent: '에이전트', task: '명령 실행', decision: '분기', approval: '승인',
  gate: '게이트', group: '그룹', note: '메모', draft: '노드',
});

export const agentLabels: Record<AgentName, string> = labels({
  codex: 'Codex', claude: 'Claude', grok: 'Grok', antigravity: 'Antigravity', manual: '수동',
});

export const threadLabels: Record<ThreadStatus, string> = labels({
  open: '열림', claimed: '처리 중', proposed: '제안됨', applied: '적용됨',
  resolved: '해결됨', rejected: '거절됨', orphaned: '대상 삭제됨',
});

export const runLabels: Record<RunStatus, string> = labels({
  running: '실행 중', waiting: '대기 중', completed: '완료', failed: '실패', cancelled: '취소됨',
});

export const stepLabels: Record<StepStatus, string> = labels({
  ready: '수행 대기', claimed: '에이전트 수행 중', waiting_approval: '승인 대기', approved: '승인됨',
  running: '실행 중', needs_check: '확인 필요', done: '완료', rejected: '거절됨', failed: '실패', skipped: '건너뜀', superseded: '대체됨',
});

export const eventLabels: Record<string, string> = labels({
  step_ready: '단계 준비', step_claimed: '단계 담당 지정', step_submitted: '결과 제출', step_rejected: '단계 거절',
  step_done: '단계 완료', step_failed: '단계 실패', step_running: '단계 실행', step_retry: '단계 재시도',
  step_confirmed: '단계 확인', step_skipped: '단계 건너뜀', step_requeued: '단계 다시 대기',
  step_recovered: '단계 복구', step_lease_expired: '단계 임대 만료', step_approved: '단계 승인',
  approval_requested: '승인 요청', approval_decided: '승인 결정', effect_reserved: '외부 작업 예약',
  effect_done: '외부 작업 완료', effect_unknown: '외부 작업 결과 불명', effect_released: '외부 작업 예약 해제',
  effect_confirmed: '외부 작업 결과 확인', run_created: '실행 생성', run_waiting: '사람 응답 대기', run_running: '실행 재개',
  command_identity_changed: '명령 파일이 바뀌어 다시 승인 요청',
  arrival_ignored: '늦게 도착한 경로 무시', join_deadlock: '합류 대기 중 진행 불가', step_superseded: '이전 회차 단계 대체',
  step_superseded_submit: '대체된 단계의 제출 거절',
  run_started: '실행 시작', run_completed: '실행 완료', run_failed: '실행 실패', run_cancelled: '실행 취소',
});

/** The condition of a line as people read it. What is saved is what the run compares. */
export const whenText = (when: string, from?: NodeKind) => from === 'approval' && when === 'approved' ? ui('승인하면') : from === 'approval' && when === 'rejected' ? ui('거절하면') : when;
export const approvalResults = ['approved', 'rejected'] as const;

/** Keep a legacy condition selectable, and allow an unset condition to be set the first time. */
export function approvalWhenOptions(current?: string): [string,string][] {
  const values = current
    ? [...new Set([...approvalResults, current])]
    : ['', ...approvalResults];
  return values.map(when=>[when,when?whenText(when,'approval'):ui('정하지 않음')]);
}

export const personName = (name: string) => name === '%EB%82%98' ? ui('나') : name;
export const itemTitle = (title?: string) => title?.trim() || ui('제목 없음');
/** The last consonant of a Hangul syllable, 0 for none. */
export function hangulEnding(text: string): number | undefined {
  const code = text.charCodeAt(text.length - 1) - 0xac00;
  return code >= 0 && code < 11172 ? code % 28 : undefined;
}
export const josa = (word: string, after: string, open: string) => word + (hangulEnding(word) ? after : open);
export const dateTime = (time: string) => new Date(time).toLocaleString(getAppLocale(), {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
