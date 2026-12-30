import assert from 'node:assert/strict';
import { test } from 'node:test';
import automation from './locales/automation.ts';
import { appLocales } from './locale.ts';
import { tr } from './messages.ts';
import { automationLoop, checkedSchedule, lastAt, nextAt, runState, scheduleText, type AutomationSchedule, type AutomationTrigger } from './automations.ts';
import { normalizeEdge, normalizeNode } from './ops.ts';
import type { FlowDoc, FlowNode, RunDetail, StepStatus } from './types.ts';

const seoul = 'Asia/Seoul', at = (text: string) => Date.parse(text + '+09:00');
const next = (schedule: AutomationSchedule, after: string) => { const then = nextAt(schedule, at(after), seoul); return then && new Date(then + 9 * 3_600_000).toISOString().slice(0, 16); };

test('다음 실행 시각은 지금보다 뒤에 오는 첫 시각이다', () => {
  const daily: AutomationSchedule = { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '08:00' }, work: AutomationSchedule = { every: 'week', days: [1, 2, 3, 4, 5], at: '09:00' };
  assert.equal(next(daily, '2026-12-30T07:59:59'), '2026-12-30T08:00');
  assert.equal(next(daily, '2026-12-30T08:00:00'), '2026-12-31T08:00');
  // Friday evening goes on to Monday.
  assert.equal(next(work, '2027-01-01T10:00'), '2027-01-04T09:00');
  assert.equal(next({ every: 'week', days: [3], at: '08:00' }, '2026-12-30T08:00'), '2027-01-06T08:00');
  assert.equal(next({ every: 'hour', minute: 10 }, '2026-12-30T08:10'), '2026-12-30T09:10');
  assert.equal(next({ every: 'hour', minute: 10 }, '2026-12-30T23:30'), '2026-12-31T00:10');
  assert.equal(next({ every: 'minutes', minutes: 15 }, '2026-12-30T08:07'), '2026-12-30T08:15');
  assert.equal(next({ every: 'minutes', minutes: 45 }, '2026-12-30T23:50'), '2026-12-31T00:00');
  assert.equal(next({ every: 'once', on: '2027-01-02', at: '15:00' }, '2026-12-30T08:00'), '2027-01-02T15:00');
  assert.equal(next({ every: 'once', on: '2026-12-30', at: '07:00' }, '2026-12-30T08:00'), undefined);
});

test('없는 날짜는 그달의 마지막 날로 읽는다', () => {
  assert.equal(next({ every: 'month', day: 32, at: '18:00' }, '2026-12-31T18:00'), '2027-01-31T18:00');
  assert.equal(next({ every: 'month', day: 31, at: '18:00' }, '2027-02-01T00:00'), '2027-02-28T18:00');
  assert.equal(next({ every: 'month', day: 1, at: '06:00' }, '2026-12-30T00:00'), '2027-01-01T06:00');
});

test('서머타임으로 시계가 바뀌어도 하루에 한 번만 온다', () => {
  const zone = 'America/New_York', half: AutomationSchedule = { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '02:30' };
  // 2027-03-14 02:30 does not exist there. 2027-11-07 01:30 comes twice.
  const spring = nextAt(half, Date.parse('2027-03-14T05:00:00Z'), zone)!;
  assert.equal(new Date(spring).toISOString(), '2027-03-14T07:30:00.000Z');
  assert.equal(new Date(nextAt(half, spring, zone)!).toISOString(), '2027-03-15T06:30:00.000Z');
  const twice: AutomationSchedule = { ...half, at: '01:30' }, autumn = nextAt(twice, Date.parse('2027-11-07T04:00:00Z'), zone)!;
  assert.equal(new Date(nextAt(twice, autumn, zone)!).toISOString(), '2027-11-08T06:30:00.000Z');
  for (const schedule of [half, twice, { every: 'hour', minute: 5 }, { every: 'minutes', minutes: 20 }] as AutomationSchedule[]) {
    let then = Date.parse('2027-03-13T00:00:00Z');
    for (let i = 0; i < 200; i++) { const later = nextAt(schedule, then, zone)!; assert.ok(later > then); then = later; }
  }
});

test('서머타임이 끝나는 날에도 몇 분마다는 그 간격대로 온다', () => {
  const zone = 'America/New_York';
  for (const [day, minutes] of [['2027-11-07T04:00:00Z', 5], ['2027-11-07T04:00:00Z', 50], ['2027-03-14T05:00:00Z', 15]] as const) {
    const schedule: AutomationSchedule = { every: 'minutes', minutes };
    let then = Date.parse(day), long = 0;
    for (let i = 0; i < 400 && then < Date.parse(day) + 26 * 3_600_000; i++) { const later = nextAt(schedule, then, zone)!; long = Math.max(long, later - then); then = later; }
    assert.equal(long, minutes * 60_000);
  }
  // Midnight begins the count anew.
  assert.equal(new Date(nextAt({ every: 'minutes', minutes: 50 }, Date.parse('2027-11-08T04:40:00Z'), zone)!).toISOString(), '2027-11-08T05:00:00.000Z');
});

test('오래 놓쳤어도 마지막으로 놓친 시각을 바로 찾는다', () => {
  const last = (schedule: AutomationSchedule, first: string, until: string) => new Date(lastAt(schedule, at(first), at(until), seoul) + 9 * 3_600_000).toISOString().slice(0, 16);
  assert.equal(last({ every: 'minutes', minutes: 5 }, '2026-12-01T08:00', '2026-12-30T09:41'), '2026-12-30T09:40');
  assert.equal(last({ every: 'hour', minute: 10 }, '2026-06-01T08:10', '2026-12-30T09:05'), '2026-12-30T08:10');
  assert.equal(last({ every: 'week', days: [1], at: '09:00' }, '2024-01-01T09:00', '2026-12-30T09:05'), '2026-12-28T09:00');
  assert.equal(last({ every: 'month', day: 32, at: '18:00' }, '2024-01-31T18:00', '2026-12-30T09:05'), '2026-11-30T18:00');
  for (const schedule of [{ every: 'once', on: '2026-12-30', at: '08:00' }, { every: 'week', days: [3], at: '08:00' }] as AutomationSchedule[]) assert.equal(last(schedule, '2026-12-30T08:00', '2026-12-30T08:00:20'), '2026-12-30T08:00');
});

test('시각을 사람이 읽는 말로 쓴다', () => {
  assert.equal(scheduleText({ every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '07:00' }), '매일 07:00');
  assert.equal(scheduleText({ every: 'week', days: [1, 2, 3, 4, 5], at: '09:00' }), '평일 09:00');
  assert.equal(scheduleText({ every: 'week', days: [1], at: '09:00' }), '매주 월요일 09:00');
  assert.equal(scheduleText({ every: 'week', days: [0, 3], at: '09:00' }), '매주 수·일 09:00');
  assert.equal(scheduleText({ every: 'month', day: 32, at: '18:00' }), '매달 말일 18:00');
  assert.equal(scheduleText({ every: 'hour', minute: 0 }), '매시간 정각');
  assert.equal(scheduleText({ every: 'minutes', minutes: 120 }), '2시간마다');
});

test('틀린 시각은 받지 않는다', () => {
  for (const wrong of [undefined, {}, { every: 'minutes', minutes: 1 }, { every: 'week', days: [], at: '08:00' }, { every: 'week', days: [7], at: '08:00' }, { every: 'week', days: [1], at: '24:00' },
    { every: 'month', day: 0, at: '08:00' }, { every: 'once', on: '2027-02-30', at: '08:00' }]) assert.equal(checkedSchedule(wrong), undefined);
  assert.deepEqual(checkedSchedule({ every: 'week', days: [3, 1, 3], at: '08:00', more: 1 }), { every: 'week', days: [1, 3], at: '08:00' });
});

test('보드끼리 끝없이 부르는 연결을 찾는다', () => {
  const after = (flow_id: string, trigger: string): { flow_id: string; trigger: AutomationTrigger } => ({ flow_id, trigger: { kind: 'board', flow_id: trigger } });
  assert.deepEqual(automationLoop([], after('a', 'a')), ['a']);
  assert.deepEqual(automationLoop([after('b', 'a'), after('c', 'b')], after('a', 'c')), ['a', 'b', 'c']);
  assert.equal(automationLoop([after('b', 'a'), after('c', 'a')], after('d', 'c')), undefined);
});

function run(nodes: Partial<FlowNode>[], edges: [string, string, string?][], steps: [string, StepStatus, string?][], status: RunDetail['run']['status']): RunDetail {
  const doc = { flow: { id: 'f', title: '재고', layout: 'LR', rev: 0, mode: 'agentic', created_at: '', updated_at: '' },
    nodes: [{ id: 'start', kind: 'start' }, ...nodes, { id: 'end', kind: 'end' }].map((node) => normalizeNode({ ...node, title: node.id } as FlowNode)),
    edges: edges.map(([source, target, when], i) => normalizeEdge({ id: 'e' + i, source, target, ...(when && { when }) })) } as FlowDoc;
  return { run: { id: 'r', flow_id: 'f', flow_rev: 0, status, inputs: {}, created_by: '', created_at: '2026-12-30T00:00:00Z', updated_at: '2026-12-30T00:01:36Z' }, snapshot: doc, approvals: [], events: [],
    steps: steps.map(([node_id, status, outcome]) => ({ run_id: 'r', node_id, visit: 1, status, outcome: outcome ?? null, attempt: 1, lease_until: null, claimed_by: null, input: null, output: null, error: null, updated_at: '' })) };
}

test('실행 하나를 자리에 없던 사람이 알아볼 상태로 바꾼다', () => {
  const nodes: Partial<FlowNode>[] = [{ id: '재고 읽기', kind: 'agent', agent: 'claude' }, { id: '부족한가', kind: 'decision', outcomes: ['예', '아니요'] }, { id: '보내기', kind: 'task', effects: 'external' }];
  const edges: [string, string, string?][] = [['start', '재고 읽기'], ['재고 읽기', '부족한가'], ['부족한가', '보내기', '예'], ['부족한가', 'end', '아니요'], ['보내기', 'end']];
  const going = runState(run(nodes, edges, [['start', 'done'], ['재고 읽기', 'claimed']], 'running'));
  assert.deepEqual([going.state, going.progress], ['running', { at: 1, of: 3, title: '재고 읽기' }]);
  const asks = runState(run(nodes, edges, [['start', 'done'], ['재고 읽기', 'done'], ['부족한가', 'done', '예'], ['보내기', 'waiting_approval']], 'waiting'));
  assert.deepEqual([asks.state, asks.note, asks.progress?.at], ['waiting', '‘보내기’ 단계', 3]);
  const none = runState(run(nodes, edges, [['start', 'done'], ['재고 읽기', 'done'], ['부족한가', 'done', '아니요'], ['end', 'done']], 'completed'));
  assert.deepEqual([none.state, none.note], ['skipped', '‘부족한가’ · 아니요']);
  const sent = runState(run(nodes, edges, [['start', 'done'], ['재고 읽기', 'done'], ['부족한가', 'done', '예'], ['보내기', 'done'], ['end', 'done']], 'completed'));
  assert.deepEqual([sent.state, sent.seconds], ['done', 96]);
  const failed = runState(run(nodes, edges, [['start', 'done'], ['재고 읽기', 'failed']], 'failed'));
  assert.deepEqual([failed.state, failed.note], ['failed', '‘재고 읽기’에서 멈춤']);
  const byHand = runState(run([{ id: '전화하기', kind: 'agent', agent: 'manual' }], [['start', '전화하기'], ['전화하기', 'end']], [['start', 'done'], ['전화하기', 'ready']], 'running'));
  assert.deepEqual([byHand.state, byHand.note], ['waiting', '‘전화하기’ 직접 하기']);
});

test('다시 하라고 되돌리는 길을 타지 않은 것은 넘어간 것이 아니다', () => {
  const nodes: Partial<FlowNode>[] = [{ id: '쓰기', kind: 'agent', agent: 'claude' }, { id: '괜찮은가', kind: 'decision', outcomes: ['예', '아니요'] }, { id: '고치기', kind: 'agent', agent: 'claude' }];
  const done = run(nodes, [['start', '쓰기'], ['쓰기', '괜찮은가'], ['괜찮은가', 'end', '예'], ['괜찮은가', '고치기', '아니요'], ['고치기', '괜찮은가']], [['start', 'done'], ['쓰기', 'done'], ['괜찮은가', 'done', '예'], ['end', 'done']], 'completed');
  assert.equal(runState(done).state, 'done');
});

test('조건과 상관없이 따로 한 일이 있으면 넘어간 것이 아니다', () => {
  const nodes: Partial<FlowNode>[] = [{ id: '소식 모으기', kind: 'agent', agent: 'claude' }, { id: '부족한가', kind: 'decision', outcomes: ['예', '아니요'] }, { id: '주문하기', kind: 'task' }, { id: '모으기', kind: 'gate', gate: 'and' }];
  const edges: [string, string, string?][] = [['start', '소식 모으기'], ['start', '부족한가'], ['부족한가', '주문하기', '예'], ['부족한가', '모으기', '아니요'], ['주문하기', 'end'], ['소식 모으기', '모으기'], ['모으기', 'end']];
  const steps = (news: 'done' | 'skipped'): [string, StepStatus, string?][] => [['start', 'done'], ['소식 모으기', news], ['부족한가', 'done', '아니요'], ['모으기', 'done'], ['end', 'done']];
  assert.equal(runState(run(nodes, edges, steps('done'), 'completed')).state, 'done');
  assert.equal(runState(run(nodes, edges, steps('skipped'), 'completed')).state, 'skipped');
  // Asking two things and doing neither is nothing done.
  const both = run([{ id: '부족한가', kind: 'decision', outcomes: ['예', '아니요'] }, { id: '바뀌었나', kind: 'decision', outcomes: ['예', '아니요'] }, { id: '주문하기', kind: 'task' }, { id: '알리기', kind: 'task' }],
    [['start', '부족한가'], ['start', '바뀌었나'], ['부족한가', '주문하기', '예'], ['부족한가', 'end', '아니요'], ['바뀌었나', '알리기', '예'], ['바뀌었나', 'end', '아니요'], ['주문하기', 'end'], ['알리기', 'end']],
    [['start', 'done'], ['부족한가', 'done', '아니요'], ['바뀌었나', 'done', '아니요'], ['end', 'done']], 'completed');
  assert.equal(runState(both).state, 'skipped');
});

test('automation translations contain all six target variants with the source placeholders', () => {
  const fields = (value: string) => [...new Set(value.match(/\{\d+\}/g))].sort();
  for (const [source, row] of Object.entries(automation)) {
    assert.equal(row.length, 6, source);
    for (const value of row) {
      assert.ok(value.trim(), source);
      assert.deepEqual(fields(value), fields(source), source);
    }
  }
  for (const locale of appLocales) {
    const format = (source: string, ...values: (string | number)[]) => tr(locale, source, ...values);
    const value = scheduleText({ every: 'once', on: '2099-02-28', at: '07:45' }, format);
    assert.match(value, /07:45/);
    assert.match(value, /28/);
    if (locale !== 'ko') assert.doesNotMatch(value, /[가-힣]/);
  }
});
