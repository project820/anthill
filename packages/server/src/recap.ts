import { randomUUID } from 'node:crypto';
import type { RecapEntry } from '@aflow/core';
import type { ActivityRow } from './activity.ts';
import { ApiError, integer, object } from './errors.ts';
import type { Store } from './store.ts';

const MAX_ID = 128;
const MAX_LINKS = 100;
const MAX_DETAIL = 4000;
const ISO_TIMESTAMP = /^((?:\d{4}|[+-]\d{6})-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function field(value: unknown, name: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new ApiError(400, `${name}은(는) ${max}자 이하의 ${allowEmpty ? '문자열' : '비어 있지 않은 문자열'}이어야 합니다.`);
  }
  return value;
}

export function recapPath(value: unknown): string {
  return field(value, 'path', 4096);
}

function timestamp(value: unknown): string {
  const at = field(value, 'at', 40);
  const match = ISO_TIMESTAMP.exec(at);
  const ms = Date.parse(at);
  if (match && Number.isFinite(ms)) {
    const day = new Date(`${match[1]}T00:00:00Z`);
    if (Number.isFinite(day.getTime()) && day.toISOString().startsWith(`${match[1]}T`)) {
      return new Date(ms).toISOString();
    }
  }
  throw new ApiError(400, 'at은(는) 시간대가 있는 올바른 ISO 시각이어야 합니다.');
}

function references(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_LINKS) {
    throw new ApiError(400, `${name}은(는) ID를 최대 ${MAX_LINKS}개 담은 배열이어야 합니다.`);
  }
  return [...new Set(value.map(id => field(id, name, MAX_ID)))];
}

function parseEntry(value: unknown): Omit<RecapEntry, 'id' | 'rev'> & { id?: string; rev?: number } {
  const raw = object(value, 'entry');
  const id = raw.id === undefined ? undefined : field(raw.id, 'id', MAX_ID);
  const rev = raw.rev === undefined ? undefined : integer(raw.rev, 'rev');
  if (rev !== undefined && (id === undefined || rev < 0)) throw new ApiError(400, 'rev는 기존 기록의 0 이상 정수여야 합니다.');
  const state = raw.state;
  if (state !== 'open' && state !== 'done' && state !== 'blocked') throw new ApiError(400, '기록 상태가 올바르지 않습니다.');
  const source = field(raw.source, 'source', 500);
  if (/[\r\n\u0085\u2028\u2029]/.test(source)) throw new ApiError(400, 'source는 한 줄이어야 합니다.');
  return {
    id, rev, state, source,
    at: timestamp(raw.at),
    title: field(raw.title, 'title', 200),
    reason: field(raw.reason, 'reason', MAX_DETAIL, true),
    result: field(raw.result, 'result', MAX_DETAIL, true),
    next: field(raw.next, 'next', MAX_DETAIL, true),
    related: references(raw.related, 'related'),
    sessions: references(raw.sessions, 'sessions'),
  };
}

function validateRelated(id: string, related: string[], entries: Map<string, RecapEntry>) {
  if (related.includes(id)) throw new ApiError(400, '기록을 순환 참조할 수 없습니다.');
  if (related.some(link => !entries.has(link))) throw new ApiError(400, '같은 프로젝트의 기록만 연결할 수 있습니다.');

  const pending = [...related];
  const visited = new Set<string>();
  while (pending.length) {
    const link = pending.pop()!;
    if (link === id) throw new ApiError(400, '기록을 순환 참조할 수 없습니다.');
    if (visited.has(link)) continue;
    visited.add(link);
    for (const parent of entries.get(link)?.related ?? []) pending.push(parent);
  }
}

export class Recap {
  constructor(private readonly store: Store) {}

  list(path: string): RecapEntry[] {
    return this.store.setting(`recap:${path}`) ?? [];
  }

  save(path: string, raw: unknown, activity: ActivityRow[]): RecapEntry {
    const { id, rev, ...fields } = parseEntry(raw);
    return this.store.transaction(() => {
      const entries = new Map(this.list(path).map(entry => [entry.id, entry]));
      const previous = id === undefined ? undefined : entries.get(id);
      if (id !== undefined && !previous) throw new ApiError(404, '프로젝트에서 수정할 기록을 찾을 수 없습니다.');
      if (previous && (rev !== previous.rev || previous.rev === Number.MAX_SAFE_INTEGER)) {
        throw new ApiError(409, '기록 버전을 다시 확인하세요.');
      }

      const sessionIds = new Set([...(previous?.sessions ?? []), ...activity.map(row => row.id)]);
      if (fields.sessions.some(session => !sessionIds.has(session))) {
        throw new ApiError(400, '같은 프로젝트의 세션만 연결할 수 있습니다.');
      }
      const entry = { ...fields, id: id ?? randomUUID(), rev: previous ? previous.rev + 1 : 0 };
      validateRelated(entry.id, entry.related, entries);
      entries.set(entry.id, entry);
      this.store.setSetting(`recap:${path}`, [...entries.values()]);
      return entry;
    });
  }
}
