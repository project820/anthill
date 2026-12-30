import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeEdge, normalizeNode, runView, type FlowDoc } from '@aflow/core';
import { checkedPlan, planPrompt, Planner, planScope, type AskPlanner } from './planner.ts';

const models = [{ agent: 'codex', model: 'astra' }, { agent: 'claude', model: 'opus' }] as const;
const board = (nodes: Parameters<typeof normalizeNode>[0][], lines: [string, string][] = []): FlowDoc => ({
  flow: { id: 'f', title: '여행', layout: 'LR', rev: 1, mode: 'concept', brainstorm: true, created_at: '', updated_at: '' },
  nodes: nodes.map(normalizeNode), edges: lines.map(([source, target]) => normalizeEdge({ id: source + target, source, target })),
});
const raw = (id: string, who: string, more = {}) => ({ id, title: '', after: [], when: '', who, model: 0, effort: 'low', web: false, task: '할 일', answer: '', ask: '', outcomes: [], ...more });

test('이어진 단계만 구성하고, 고른 노드가 있으면 그 노드만 구성한다', () => {
  const doc = board([{ id: 'a', kind: 'draft', title: '갈 곳' }, { id: 'b', kind: 'draft', title: '숙소' }, { id: 'c', kind: 'note', title: '따로 적은 메모' }, { id: 'g', kind: 'group', title: '묶음' }], [['a', 'b']]);
  const all = planScope(doc, runView(doc)), some = planScope(doc, runView(doc), ['b', 'g']);
  assert.deepEqual([all.steps.map((node) => node.id), all.mayAdd], [['a', 'b'], false]);
  assert.deepEqual([some.steps.map((node) => node.id), some.mayAdd], [['b'], false]);
  assert.match(planPrompt('부산', doc, runView(doc), some, models), /"다른 단계":\[\{"id":"a"/);
});

test('제안은 물어본 단계만, 고를 수 있는 모델로만 받아들인다', () => {
  const doc = board([{ id: 'a', kind: 'draft', title: '갈 곳' }, { id: 'b', kind: 'draft', title: '숙소' }], [['a', 'b']]), scope = planScope(doc, runView(doc));
  const steps = checkedPlan({ steps: [raw('a', 'agent', { model: 1, web: true }), raw('a', 'note'), raw('b', 'write'), raw('남의것', 'agent'), raw('x', 'agent', { title: '새 단계' }), { id: 5 }, null].filter(Boolean) }, scope, models);
  assert.deepEqual(steps.map((step) => [step.id, step.who, step.agent, step.model, step.web]), [['a', 'agent', 'claude', 'opus', true], ['b', 'write', undefined, undefined, undefined]]);
  assert.equal(steps[1].ask, '이 단계에 쓸 내용을 적어 주세요.');
  assert.equal(checkedPlan({ steps: [raw('a', 'agent', { model: 99 })] }, scope, models)[0].model, 'astra');
  assert.deepEqual(checkedPlan({ steps: [raw('a', 'decision', { outcomes: ['예'] })] }, scope, models), []);
});

test('만드는 단계는 결과물 종류와 비율, 그림체를 받고 빠진 것은 종류에 맞게 채운다', () => {
  const doc = board([{ id: 'a', kind: 'draft', title: '그림' }, { id: 'b', kind: 'draft', title: '확인' }], [['a', 'b']]), scope = planScope(doc, runView(doc));
  const makes = (more: object, engine?: 'codex' | 'grok' | 'none') => checkedPlan({ steps: [raw('a', 'agent', { web: true, ...more })] }, scope, models, engine)[0];
  assert.deepEqual(makes({ makes: 'images', ratio: '16:9', style: '유화' }, 'grok').makes, { kind: 'images', ratio: '16:9', engine: 'grok', style: '유화' });
  assert.deepEqual([makes({ makes: 'images', ratio: '7:1' }, 'none').makes, makes({ makes: 'cards' }, 'none').makes, makes({ makes: 'video' }).makes],
    [{ kind: 'images', ratio: '1:1', engine: 'codex' }, { kind: 'cards', ratio: '2:3', engine: 'none' }, { kind: 'video', ratio: '16:9', engine: 'grok' }]);
  // 그리는 단계는 찾아보지 않고, 사람이 확인하는 단계는 아무것도 그리지 않는다.
  assert.deepEqual([makes({ makes: 'images' }).web, makes({ makes: '' }).web, makes({ makes: 'poem' }).makes], [undefined, true, undefined]);
  assert.equal(checkedPlan({ steps: [raw('b', 'approval', { makes: 'images' })] }, scope, models)[0].makes, undefined);
});

test('빈 보드에서는 새 단계를 앞에서 나온 단계 뒤에만 잇는다', () => {
  const doc = board([{ id: 'root', kind: 'draft', title: '여행' }]), scope = planScope(doc, runView(doc));
  assert.equal(scope.mayAdd, true);
  const steps = checkedPlan({ steps: [raw('new1', 'agent', { title: '찾기', after: ['new2'] }), raw('new2', 'agent', { title: '짜기', after: ['new1', '없음'] })] }, scope, models);
  assert.deepEqual(steps.map((step) => [step.id, step.after]), [['new1', []], ['new2', ['new1']]]);
});

test('비공개 원문은 보내지 않고, 실패하면 원문 없이 이유만 알린다', async () => {
  const doc = board([{ id: 'a', kind: 'draft', title: '갈 곳', stageRef: { source: 's', step: 0 } as never, body: '비공개 원문' }, { id: 'b', kind: 'draft', title: '숙소' }], [['a', 'b']]);
  const sent: string[] = [], ask = (reply: Awaited<ReturnType<AskPlanner>>): AskPlanner => async (_, prompt) => { sent.push(prompt); return reply; };
  const signal = new AbortController().signal, mine = { agent: 'codex' as const, model: 'astra' };
  const { steps } = await new Planner(ask({ output: { steps: [raw('b', 'agent')] } })).plan(doc, [], '부산', undefined, models, mine, signal);
  assert.equal(steps.length, 1);
  assert.doesNotMatch(sent[0], /비공개 원문/);
  const fails = (error: string, says: RegExp) => assert.rejects(new Planner(ask({ error })).polish(doc, [], '부산', mine, signal), (thrown: Error) => says.test(thrown.message) && !/비공개/.test(thrown.message));
  await fails('Codex 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도하거나 다른 모델을 고르세요.', /사용 한도/);
  await fails('HTTP 429 비공개 원문', /답을 받지 못했습니다/);
  await assert.rejects(new Planner(ask({ output: { steps: [] } })).plan(board([]), [], '', undefined, models, mine, signal), /먼저 적어/);
  const kept = applyOps(doc, [{ op: 'flow.update', set: { goal: '부산 1박 2일' } }]);
  assert.equal(runView(kept).flow.goal, '부산 1박 2일');
  assert.equal(applyOps(kept, [{ op: 'flow.update', set: { goal: null } }]).flow.goal, undefined);
});

test('빠뜨린 단계가 있으면 그 단계만 다시 묻는다', async () => {
  const doc = board([{ id: 'a', kind: 'draft', title: '갈 곳' }, { id: 'b', kind: 'draft', title: '숙소' }, { id: 'c', kind: 'draft', title: '일정' }], [['a', 'b'], ['b', 'c']]);
  const prompts: string[] = [], replies = [[raw('a', 'agent'), raw('b', 'agent')], [raw('c', 'agent'), raw('a', 'note')]];
  const planner = new Planner(async (_, prompt) => { prompts.push(prompt); return { output: { steps: replies[prompts.length - 1] } }; });
  const { steps } = await planner.plan(doc, [], '부산', undefined, models, { agent: 'codex', model: 'astra' }, new AbortController().signal);
  assert.deepEqual(steps.map((step) => [step.id, step.who]), [['a', 'agent'], ['b', 'agent'], ['c', 'agent']]);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /"정할 단계":\[\{"id":"c"/);
});

test('명령과 규칙 분기는 건드리지 않고, 이미 갈라진 길은 담당과 결과 이름을 지킨다', () => {
  const doc = board([{ id: 'a', kind: 'draft', title: '찾기' }, { id: 'cmd', kind: 'task', title: '명령', run: ['echo', 'x'] }, { id: 'rule', kind: 'decision', title: '규칙', rule: '1 == 1', outcomes: ['참', '거짓'] },
    { id: 'pick', kind: 'decision', title: '고르기', agent: 'codex', outcomes: ['바다', '산'] }, { id: 'one', kind: 'approval', title: '확인' }, { id: 'sea', kind: 'draft', title: '바다로' }, { id: 'hill', kind: 'draft', title: '산으로' }],
    [['a', 'cmd'], ['cmd', 'rule'], ['rule', 'one'], ['one', 'pick']]);
  doc.edges.push(...([['sea', '바다'], ['hill', '산']] as const).map(([target, when]) => normalizeEdge({ id: 'pick' + target, source: 'pick', target, when })));
  const scope = planScope(doc, runView(doc));
  assert.deepEqual(scope.steps.map((node) => node.id), ['a', 'pick', 'one', 'sea', 'hill']);
  assert.match(planPrompt('여행', doc, runView(doc), scope, models), /"갈래":\["바다","산"\]/);
  const steps = checkedPlan({ steps: [raw('cmd', 'agent'), raw('pick', 'decision', { outcomes: ['해변', '계곡'] }), raw('one', 'agent')] }, scope, models);
  assert.deepEqual(steps.map((step) => [step.id, step.who, step.outcomes]), [['pick', 'decision', ['바다', '산']], ['one', 'agent', undefined]]);
  assert.deepEqual(checkedPlan({ steps: [raw('pick', 'agent')] }, scope, models), []);
});

test('갈라졌다가 OR 게이트로 다시 만나는 흐름을 받고, 이어지지 않는 갈래는 정리한다', () => {
  const doc = board([{ id: 'root', kind: 'draft', title: '여행' }]), scope = planScope(doc, runView(doc)), add = (id: string, who: string, after: string[], more = {}) => raw(id, who, { title: id, after, ...more });
  const plan = (steps: unknown[]) => checkedPlan({ steps }, scope, models).map((step) => [step.id, step.who, step.after, step.when, step.outcomes]);
  assert.deepEqual(plan([add('a', 'agent', []), add('b', 'agent', []), add('f', 'decision', ['a', 'b'], { outcomes: ['맑음', '비', '눈'] }), add('c', 'agent', ['f'], { when: '맑음' }), add('d', 'agent', ['f']), add('g', 'any', ['c', 'd']), add('z', 'agent', ['g'], { when: '비' })]), [
    ['a', 'agent', [], undefined, undefined], ['b', 'agent', [], undefined, undefined], ['f', 'decision', ['a', 'b'], undefined, ['맑음', '비']],
    ['c', 'agent', ['f'], '맑음', undefined], ['d', 'agent', ['f'], '비', undefined], ['g', 'any', ['c', 'd'], undefined, undefined], ['z', 'agent', ['g'], undefined, undefined]]);
  // 갈래에 딸린 자료는 갈림길 앞에서 기다린다. 이름만 적고 잇지 않은 갈래도 잇는다.
  assert.deepEqual(plan([add('a', 'agent', []), add('b', 'agent', []), add('f', 'decision', ['b'], { outcomes: ['비', '맑음'] }), add('c', 'agent', ['a', 'f'], { when: '비' }), add('d', 'agent', ['a'], { when: '맑음' }), add('g', 'any', ['c', 'd'])]).map((step) => [step[0], step[2], step[3]]),
    [['a', [], undefined], ['b', [], undefined], ['f', ['b', 'a'], undefined], ['c', ['f'], '비'], ['d', ['f'], '맑음'], ['g', ['c', 'd'], undefined]]);
  assert.deepEqual(plan([add('f', 'decision', [], { outcomes: ['예', '아니요'] }), add('c', 'agent', ['f'], { when: '예' }), add('g', 'any', ['c'])]).map((step) => step[1]), ['agent', 'agent']);
  // 게이트를 빠뜨리거나 엉뚱한 곳에 두어도, 갈래가 다시 만나는 자리에 놓인다.
  assert.deepEqual(plan([add('f', 'decision', [], { outcomes: ['예', '아니요'] }), add('c', 'agent', ['f'], { when: '예' }), add('d', 'agent', ['f'], { when: '아니요' }), add('k', 'approval', ['c', 'd']), add('g', 'any', ['k']), add('z', 'agent', ['g'])]).slice(3).map((step) => [step[0], step[1], step[2]]),
    [['k-or', 'any', ['c', 'd']], ['k', 'approval', ['k-or']], ['z', 'agent', ['k']]]);
});

test('나란한 조사는 모두 기다리고, 원래 있던 노드도 갈래가 되면 결과마다 길을 갖는다', () => {
  const doc = board([{ id: 'root', kind: 'draft', title: '여행' }]), scope = planScope(doc, runView(doc)), made = (id: string, who: string, after: string[], more = {}) => raw(id, who, { title: id, after, ...more });
  const side = checkedPlan({ steps: [made('a', 'agent', []), made('b', 'agent', []), made('g', 'any', ['a', 'b']), made('c', 'agent', ['g'])] }, scope, models);
  assert.deepEqual(side.map((step) => [step.id, step.after]), [['a', []], ['b', []], ['c', ['a', 'b']]]);
  const fork = checkedPlan({ steps: [raw('root', 'decision', { outcomes: ['비', '맑음'] }), made('x', 'agent', ['root'], { when: '비' }), made('y', 'agent', ['root'], { when: '맑음' }), made('z', 'agent', ['x', 'y'])] }, scope, models);
  assert.deepEqual(fork.map((step) => [step.who, step.when]), [['decision', undefined], ['agent', '비'], ['agent', '맑음'], ['any', undefined], ['agent', undefined]]);
  const linked = board([{ id: 'a', kind: 'draft', title: '날씨' }, { id: 'b', kind: 'draft', title: '실내' }, { id: 'c', kind: 'draft', title: '야외' }], [['a', 'b'], ['a', 'c']]);
  assert.equal(checkedPlan({ steps: [raw('a', 'decision', { outcomes: ['비', '맑음'] })] }, planScope(linked, runView(linked)), models)[0].who, 'agent');
});
