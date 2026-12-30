export type RulesHarness = 'codex' | 'claude';

export type ProjectRules = {
  sources: {
    id: string;
    label: string;
    scope: 'global' | 'project';
    version: string;
  }[];
  rules: {
    id: string;
    source: string;
    line: number;
    title: string;
    text: string;
    kind: 'rule' | 'step' | 'condition' | 'command';
    section?: string;
    ordinal?: number;
    /** Present for a documented command with no arguments beyond the key. */
    key?: string;
  }[];
  events: {
    at: string;
    kind: 'start' | 'complete' | 'abort' | 'call' | 'result';
    label: string;
    outcome?: 'success' | 'failure';
    /** Fixed vocabulary found in a wrapper request, never execution evidence. */
    mentions?: string[];
    /** A child command's reported status, not the outcome of the enclosing call. */
    reportedExit?: number;
    /** Local to one log, based on the call's physical line and block index. */
    callId?: string;
    /** Observed command matches the allowlisted key without additional arguments. */
    exact?: true;
    key?: string;
    evidence: { line: number; record: string; byteOffset?: number };
  }[];
  notes: string[];
};
