import { ui } from './i18n.ts';
import type { BrainMark } from '@aflow/core';

type IssueKind = Exclude<BrainMark, 'none'> | 'keep' | 'discuss';

export const issueLabels = {
  get risk(){return ui('점검');},
  get question(){return ui('질문');},
  get discussion(){return ui('함께 고민');},
  get alternative(){return ui('다른 안');},
  get discuss(){return ui('논의 중');},
  get keep(){return ui('원안 유지');},
} as const satisfies Record<IssueKind, string>;

const icons = {
  risk: <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v4m0 4h.01" />,
  question: <><circle cx="12" cy="12" r="9.5" /><path d="M9 9a3 3 0 1 1 4.4 2.65Q12 12.4 12 14m0 3h.01" /></>,
  discussion: <path d="M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-6 4v-4.2A3 3 0 0 1 3 15V7a3 3 0 0 1 3-3ZM8 11h.01M12 11h.01M16 11h.01" />,
  alternative: <path d="M5 21v-4a9 9 0 0 1 9-9h6m-4-4 4 4-4 4M5 17V3m-3 3 3-3 3 3" />,
  discuss: <><circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l4 2.5" /></>,
  keep: <path d="m3.5 12 5.5 5.5L20.5 6" />,
};

export function IssueBadge({ kind }: { kind: IssueKind }) {
  return <span className="issue-badge" data-issue={kind}>
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {icons[kind]}
    </svg>{issueLabels[kind]}
  </span>;
}
