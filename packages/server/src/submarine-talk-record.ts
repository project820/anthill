import type { AssistantMessage, BrainTurn, TalkEdit } from '@aflow/core';
import { renderSubmarineSummary } from '../../core/src/submarineContext.ts';
import { requestLocale } from './language.ts';
import type { Fold, StoredAssistantMessage } from './store.ts';
import type { Entry } from './submarine-talk-words.ts';

/** Where the talk is written down: among the messages of the assistant beside the board, which knows it from there. */
export interface TalkRecord {
  /** The boundary of now. It is read from where the board is stored each time. */
  fold(flowId: string): Fold;
  /** The version of the board when what was said was last wiped out. -1 when it never was. */
  wiped(flowId: string): number;
  /** The latest of what was said to either of them and thought beside the board, as far as Submarine may be told. left: there is more that it may not. */
  past(flowId: string): { messages: AssistantMessage[]; turns: readonly BrainTurn[]; left: boolean };
  note(flowId: string, message: Pick<StoredAssistantMessage, 'role' | 'actor' | 'body' | 'model' | 'fold'> & Partial<Pick<AssistantMessage, 'status' | 'error' | 'submarine'>>): void;
  /** What came of a proposal that was shown in the talk. */
  settled(flowId: string, proposal: string, state: TalkEdit['state']): void;
}

const STATES: Record<TalkEdit['state'], string> = { open: '아직 저장 전', saved: '저장됨', withdrawn: '저장하지 않고 내려감', replaced: '다른 제안으로 바뀜', undone: '저장했다가 되돌림' };
export const endOf = ({ summary, state }: TalkEdit) => '제안: ' + renderSubmarineSummary(requestLocale(), summary) + ', ' + STATES[state];
const DECIDED = { applied: '적용했다', rejected: '거절했다', stale: '적용하지 못했다. 보드가 바뀌어서다' };

/** Something said or done beside the board. key: tells whether the model knows of it. */
export interface Beside { key: string; entry: Entry }

/** The latest of what was said to the assistant and of what was thought further there. Never what is still being answered. */
export function besideOf(messages: readonly AssistantMessage[], turns: readonly BrainTurn[] = []): Beside[] {
  type Told = Beside & { at: string };
  const said = messages.flatMap(({ id, role, body, questions, proposal, error, status, submarine, created_at: at, updated_at }): Told[] => {
    if (status === 'pending') return [];
    const text = [body, ...questions.map(({ text }) => text)].filter((one) => one.trim()).join(' ');
    if (!text && !proposal && !submarine?.edit) return role === 'assistant' && error && !submarine ? [{ key: id, at, entry: { who: '오른쪽 AI', text: '답하지 못했다.' } }] : [];
    return [{ key: id, at, entry: { who: submarine ? role === 'user' ? '사람' : '서브마린' : role === 'user' ? '사람(오른쪽 AI에게)' : '오른쪽 AI', text,
      ...(submarine?.edit ? { edit: submarine.edit } : proposal && { end: '제안: ' + proposal.summary + (proposal.status === 'pending' ? ', 아직 적용 전' : '') }) } },
      ...(proposal && proposal.status !== 'pending' ? [{ key: id + ':' + proposal.status, at: updated_at, entry: { who: '사람' as const, text: '(오른쪽 AI의 제안을 ' + DECIDED[proposal.status] + ')' } }] : [])];
  });
  const thought = turns.filter(({ status }) => status === 'done').slice(-5).flatMap(({ id, targetTitle, text, reply, understanding, manual, ideas, outline, createdAt: at }): Told[] => {
    const found = [...ideas, ...outline?.parts ?? []].map(({ title }) => title), answer = [reply || understanding, found.length ? '떠올린 것: ' + found.join(', ') : ''].filter(Boolean).join(' ');
    return [...(text.trim() ? [{ key: id, at, entry: { who: '사람(오른쪽 AI에게)' as const, text: '‘' + targetTitle + '’에 대해: ' + text } }] : []), ...(!manual && answer ? [{ key: id + ':a', at, entry: { who: '오른쪽 AI' as const, text: answer } }] : [])];
  });
  return [...said, ...thought].map((one, i) => ({ one, i })).sort((a, b) => a.one.at < b.one.at ? -1 : a.one.at > b.one.at ? 1 : a.i - b.i).map(({ one: { key, entry } }) => ({ key, entry }));
}
