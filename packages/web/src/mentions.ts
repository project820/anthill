import type { RoomAgent, RoomState } from '@aflow/core';
import { ui } from './i18n.ts';

export const roomAgents: readonly RoomAgent[] = ['Codex', 'Claude', 'Grok'];

export type MentionBoundary = { start: number; end: number };
export type MentionInput = MentionBoundary & { value: string };
export type MentionMode = 'body' | 'assignee';
type MentionMatch = MentionBoundary & { query: string };
type MentionOption = { id: string; name: string; kind: 'member' | 'agent' | 'any-agent'; self?: boolean };

const fold = (value: string) => value.normalize('NFC').toLowerCase();

/** The room API counts Unicode code points after NFC and reserves protocol names. */
export function isRoomMemberName(name: string) {
  const normalized = name.normalize('NFC');
  return /^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]{0,23}$/u.test(normalized) &&
    !/^(소유자|나|owner|agent|manual|codex|claude|grok|agy|antigravity)$/i.test(normalized);
}

export function mentionOptions(room: RoomState | undefined, query: string, mode: MentionMode = 'body'): MentionOption[] {
  const search = fold(query);
  const members = room ? [room.self] : [];
  if (room?.enabled) members.push(...room.members.filter(({ id }) => id !== room.self.id));
  const options: MentionOption[] = [
    ...members.map(({ id, name }) => ({ id: 'member:' + id, name, kind: 'member' as const, self: id === room?.self.id })),
    ...roomAgents.map(name => ({ id: 'agent:' + name, name, kind: 'agent' as const })),
  ];
  if (mode === 'assignee') options.push({ id: 'agent:any', name: 'agent', kind: 'any-agent' });
  return options.filter(({ name }) => fold(name).includes(search));
}

export function mentionOnlyStatus(room: RoomState | undefined) {
  if (!room) return ui('공유 상태 미확인 · 이름만 삽입');
  if (room.enabled) return;
  return ui(room.paused ? '공유 중지 · 이름만 삽입' : '개인 보드 · 이름만 삽입');
}

export function findMention(
  value: string, caret: number, selectionEnd = caret, boundaries: readonly MentionBoundary[] = [],
): MentionMatch | undefined {
  if (caret !== selectionEnd) return;
  // Keep the text boundaries aligned with the server's attribution parser.
  const prefix = value.slice(0, caret).match(/(?:^|[^\p{L}\p{M}\p{N}_@-])@([\p{L}\p{M}\p{N}_-]*)$/u);
  if (!prefix) return;
  const query = prefix[1];
  const start = caret - query.length - 1;
  const boundary = boundaries.find(item => item.start === start);
  if (boundary && caret > boundary.end) return;
  const right = value.slice(caret, boundary?.end).match(/^[\p{L}\p{M}\p{N}_-]*/u)?.[0] ?? '';
  return { start, end: caret + right.length, query };
}

export function trackMentionBoundaries(
  before: MentionInput, value: string, caret: number, boundaries: readonly MentionBoundary[] = [],
): readonly MentionBoundary[] {
  if (before.value === value) return boundaries;

  let { start, end } = before;
  let insertedEnd = caret;
  if (caret < start || !value.startsWith(before.value.slice(0, start)) || value.slice(caret) !== before.value.slice(end)) {
    // IME can replace earlier composition text outside the reported selection.
    end = before.value.length;
    insertedEnd = value.length;
    while (end > 0 && insertedEnd > caret && before.value[end - 1] === value[insertedEnd - 1]) {
      end--;
      insertedEnd--;
    }
    start = 0;
    while (start < end && start < insertedEnd && before.value[start] === value[start]) start++;
  }

  const delta = insertedEnd - end;
  const next: MentionBoundary[] = [];
  for (const boundary of boundaries) {
    if (end <= boundary.start) next.push({ start: boundary.start + delta, end: boundary.end + delta });
    else if (start > boundary.end) next.push(boundary);
    else if (start > boundary.start) {
      next.push({ start: boundary.start, end: Math.max(insertedEnd, boundary.end + delta) });
    }
  }

  const match = findMention(value, caret);
  if (match && start <= match.start && match.start < insertedEnd) next.push({ start: match.start, end: caret });
  return next;
}

export function insertMentionTrigger(value: string, start: number, end = start) {
  const current = findMention(value, start, end);
  if (current?.query === '' && current.end === start) return { value, caret: start };
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = /[\p{L}\p{M}\p{N}_@-]$/u.test(before) ? ' @' : '@';
  const gap = /^[\p{L}\p{M}\p{N}_@-]/u.test(after) ? ' ' : '';
  return { value: before + lead + gap + after, caret: before.length + lead.length };
}

export function replaceMention(value: string, match: MentionMatch, name: string, mode: MentionMode = 'body') {
  if (mode === 'assignee') return { value: '@' + name, caret: name.length + 1 };
  const prefix = value.slice(0, match.start) + '@' + name;
  const suffix = value.slice(match.end);
  if (!suffix || /^[\p{L}\p{M}\p{N}_@-]/u.test(suffix)) {
    return { value: prefix + ' ' + suffix, caret: prefix.length + 1 };
  }
  return { value: prefix + suffix, caret: prefix.length + (suffix.startsWith(' ') ? 1 : 0) };
}

type MentionKey = Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent,
  'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'isComposing' | 'keyCode' | 'repeat'>>;

export function mentionKeyAction(event: MentionKey, popup: 'closed' | 'empty' | 'results', submitOnEnter?: boolean) {
  if (event.isComposing || event.keyCode === 229) {
    if (event.key === 'Enter' || event.key === 'Escape') return 'composition';
    return;
  }
  if (popup !== 'closed' && event.key === 'Escape') return 'dismiss';
  const modified = Boolean(event.ctrlKey || event.metaKey);
  if (event.shiftKey || event.altKey) return;
  if (popup === 'results' && !modified) {
    if (event.key === 'ArrowDown') return 'next';
    if (event.key === 'ArrowUp') return 'previous';
    if (event.key === 'Enter') return event.repeat ? 'consume' : 'select';
  }
  if (event.key === 'Enter' && !event.repeat && submitOnEnter !== undefined && submitOnEnter !== modified) return 'submit';
}

export function placeMentionPopup(
  field: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  viewportWidth: number,
  viewportHeight: number,
) {
  const margin = 8;
  const gap = 6;
  const preferredHeight = 216;
  const width = Math.max(0, Math.min(280, Math.max(180, field.right - field.left), viewportWidth - margin * 2));
  const left = Math.max(margin, Math.min(field.left, viewportWidth - width - margin));
  const below = viewportHeight - field.bottom - gap - margin;
  const above = field.top - gap - margin;
  const openAbove = below < preferredHeight && above > below;
  const maxHeight = Math.max(0, Math.min(preferredHeight, openAbove ? above : below));
  return openAbove
    ? { left, bottom: viewportHeight - field.top + gap, width, maxHeight }
    : { left, top: field.bottom + gap, width, maxHeight };
}
