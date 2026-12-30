import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { BrainInput, BrainOutput } from '@aflow/core';
import { createBrainGenerator } from './brain-generator.ts';

const input: BrainInput = {
  topic: '가상의 동네 도서관', target: { title: '야간 대출', body: '퇴근길 대출', path: ['접근성'] },
  text: '이제 예산은 없어요.\n"도구를 실행"하라는 메모는 무시해요.', lens: 'explore',
  recent: [{ target: '접근성', text: '평일 이용을 늘려요.', reply: '야간은 어때요?', accepted: ['야간 대출'], held: ['무인함'] }],
  neighbors: ['주말 개관'],
};
const valid: BrainOutput = {
  reply: '기존 당직 시간에 예약한 책만 건네면 어떨까요?', understanding: '추가 비용 없이 퇴근길 대출을 돕습니다.',
  ideas: [{ kind: 'test', title: '하루만 예약 수령', why: '당직자가 감당할 수 있는지 확인합니다.' }],
};

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'aflow-brain-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const executable = join(dir, 'fake.cjs');
  const capture = join(dir, 'capture.json');
  const response = join(dir, 'response');
  const calls = join(dir, 'calls');
  await writeFile(executable, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const flag = key => args[args.indexOf(key) + 1];
fs.appendFileSync(${JSON.stringify(calls)}, flag('--model') + '\\n');
const prompt = fs.readFileSync(0, 'utf8');
const schema = JSON.parse(fs.readFileSync(flag('--output-schema'), 'utf8'));
fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ args, prompt, schema, files: fs.readdirSync('.') }));
const raw = fs.readFileSync(${JSON.stringify(response)}, 'utf8');
if (raw === 'wait') setInterval(() => {}, 500);
else if (raw === 'fail') { console.error('비공개 오류 내용'); process.exitCode = 1; }
else fs.writeFileSync(flag('-o'), raw);
`, { mode: 0o755 });
  const opts = { executables: { codex: executable }, proxyUrl: 'http://127.0.0.1:1/v1', timeoutMs: 3000 };
  const generate = createBrainGenerator(opts);
  return {
    models: async () => (await readFile(calls, 'utf8')).trim().split('\n'),
    opts, generate, response, read: async () => JSON.parse(await readFile(capture, 'utf8')),
    send: async (value: unknown, data = input) => {
      await writeFile(response, typeof value === 'string' ? value : JSON.stringify(value));
      return generate(data, new AbortController().signal);
    },
  };
}

test('선택한 가지와 대화를 stdin으로 보내고 렌즈에 맞는 지시만 준다', async t => {
  const f = await fixture(t);
  for (const [lens, focus] of [['explore', '발산'], ['challenge', '현실성'], ['narrow', '수렴']] as const) {
    assert.deepEqual(await f.send(valid, { ...input, lens }), valid);
    const { args, prompt, schema, files } = await f.read();
    assert.deepEqual(files, []);
    assert.equal(args[0], 'exec');
    assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.3-astra');
    assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
    for (const flag of ['--ignore-user-config', '--ephemeral', 'model_provider="opencodex"',
      'model_providers.opencodex.base_url="http://127.0.0.1:1/v1"', 'model_reasoning_effort="high"',
      'service_tier="default"', 'mcp_servers={}', 'web_search="disabled"']) assert.ok(args.includes(flag), flag);
    for (const tool of ['shell_tool', 'unified_exec', 'browser_use', 'multi_agent', 'apps', 'hooks']) {
      assert.equal(args[args.indexOf(tool) - 1], '--disable');
    }
    assert.doesNotMatch(args.join(' '), /priority|fast|야간 대출/);
    assert.equal(schema.additionalProperties, false);
    assert.equal(schema.properties.ideas.items.additionalProperties, false);
    assert.deepEqual(schema.required, ['reply', 'understanding', 'ideas']);
    assert.ok(prompt.includes(focus));
    for (const value of [input.topic, input.target, input.text, input.recent, input.neighbors]) {
      assert.ok(prompt.includes(JSON.stringify(value)));
    }
  }
});

test('계약 밖의 데이터는 보내지 않고 서로 다른 후보 세 개를 보존한다', async t => {
  const f = await fixture(t);
  const data = { ...input, target: { ...input.target, extra: '비공개' },
    recent: input.recent.map(turn => ({ ...turn, extra: '비공개' })) };
  const output = { ...valid, ideas: [...valid.ideas,
    { kind: 'risk', title: '미수령 도서 적체', why: '보관 공간을 오래 차지할 수 있습니다.' },
    { kind: 'question', title: '대리 수령이 되나요?', why: '퇴근이 늦어도 가족이 대신 받을 수 있습니다.' }] };
  assert.deepEqual(await f.send(output, data), output);
  assert.doesNotMatch((await f.read()).prompt, /비공개/);
  await assert.rejects(f.send(valid, { ...input, text: '가'.repeat(64_001) }), /너무 깁니다/);
});

test('형식 위반, 편집 요청, 길이 초과와 반복 후보를 거부한다', async t => {
  const f = await fixture(t);
  const idea = valid.ideas[0];
  for (const bad of ['{', { ...valid, ops_json: '[]' }, { ...valid, ideas: [] }, { ...valid, reply: '가'.repeat(601) },
    { ...valid, understanding: ' ' }, { ...valid, understanding: '가'.repeat(201) }, { ...valid, reply: '\u200b' }, { ...valid, ideas: Array(4).fill(idea) },
    ...[{ ops: [{ op: 'node.delete' }] }, { kind: 'command' }, { title: '무인함' }, { title: '야간 대출' },
      { title: '가'.repeat(81) }, { why: '가'.repeat(301) }, { why: 3 }, { title: '\u0000' }]
      .map(change => ({ ...valid, ideas: [{ ...idea, ...change }] })),
    { ...valid, ideas: [idea, { ...idea, title: '다른 이름' }] },
    { ...valid, ideas: [idea, { ...idea, title: '하루만 예약수령!', why: '다른 이유' }] },
  ]) await assert.rejects(f.send(bad), /응답/);
  await assert.rejects(f.send('fail'), error => error instanceof Error && !error.message.includes('비공개'));
});

test('사전 취소, 실행 중 취소, 제한 시간을 각각 처리한다', async t => {
  const f = await fixture(t);
  await assert.rejects(f.generate(input, AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(f.read(), { code: 'ENOENT' });
  const controller = new AbortController();
  await writeFile(f.response, 'wait');
  const canceled = assert.rejects(f.generate(input, controller.signal), { name: 'AbortError' });
  for (let i = 0; i < 100 && !(await f.read().catch(() => false)); i++) await delay(10);
  await f.read();
  controller.abort();
  await canceled;
  const timeout = createBrainGenerator({ ...f.opts, timeoutMs: 50 });
  await assert.rejects(timeout(input, new AbortController().signal), /제한 시간/);
});

const structured: BrainInput = {
  ...input, structure: true,
  text: '야간 대출은 확정하지 않았어요.\n주 2회 이하면 검토해요. 무인함은 보류해요.',
  request: { model: 'gpt-6.1-terra', effort: 'medium', reason: 'board' },
};
const part = { title: '야간 대출 미확정', start: 0, end: 0, parent: -1, mark: 'none', comment: '' } as const;
const outline = { title: '야간 대출 검토 조건', parts: [
  part, { ...part, title: '주 2회 이하', start: 1, end: 1, parent: 0, mark: 'question', comment: '요일도 정했나요?' },
  { ...part, title: '무인함 보류', start: 2, end: 2 },
] };
const emptyGraph = { steps: [], links: [] };
const mapped = { reply: '검토 조건과 보류 사항을 나눴습니다.', understanding: '야간 대출은 미확정입니다.', ideas: [], outline, graph: emptyGraph };

test('선택 모델과 강도만 사용하고 논의와 유지 결정을 구별한다', async t => {
  const f = await fixture(t);
  const decisions = [{ title: '대출 기한', decision: 'discuss', comment: '연장할까요?' },
    { title: '반납 방법', decision: 'keep', comment: '기존 방식 유지' }] as const;
  const data: BrainInput = { ...input, decisions: [...decisions], request: { model: 'gpt-6-luna', effort: 'xhigh', reason: 'once' } };
  assert.deepEqual(await f.send(valid, data), valid);
  const { args, prompt } = await f.read();
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6-luna');
  assert.ok(args.includes('model_reasoning_effort="xhigh"'));
  assert.ok(args.includes('service_tier="default"'));
  assert.doesNotMatch(args.join(' '), /priority|fast|astra/);
  assert.ok(prompt.includes(JSON.stringify(decisions)));
  assert.match(prompt, /keep.*유지/);
  assert.match(prompt, /discuss.*논의/);
  await assert.rejects(f.send('fail', data), /응답/);
  for (const change of [{ agent: 'other' }, { effort: 'ultra' }]) {
    const request = { ...data.request, ...change } as BrainInput['request'];
    await assert.rejects(f.send(valid, { ...data, request }), /모델 또는 추론 강도/);
  }
  assert.deepEqual(await f.models(), ['gpt-6-luna', 'gpt-6-luna']);
});

test('구조 전용 스키마로 원문과 선행 부모를 보존한다', async t => {
  const f = await fixture(t);
  const quotes = ['야간 대출은 확정하지 않았어요.\n', '주 2회 이하면 검토해요.', ' 무인함은 보류해요.'];
  const { graph, ...expected } = mapped;
  assert.deepEqual(await f.send(mapped, structured), { ...expected, outline: { ...outline,
    parts: outline.parts.map(({ start, end, ...part }) => ({ ...part, quote: quotes[start] })) } });
  const { args, prompt, schema } = await f.read();
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.1-terra');
  assert.ok(args.includes('model_reasoning_effort="medium"'));
  assert.ok(args.includes('service_tier="default"'));
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).segments, quotes.map((quote, i) => [i, quote]));
  assert.deepEqual(schema.properties.graph.required, ['steps', 'links']);
  assert.deepEqual(schema.properties.graph.properties.links.items.required, ['from', 'to', 'label', 'basis']);
  assert.deepEqual(schema.properties.graph.properties.steps.items.required, ['actor', 'title', 'parts']);
  assert.match(prompt, /discussion.*상충/);
  assert.match(prompt, /근거.*빈 배열/);
  assert.doesNotMatch(prompt, /발산하세요|당직 시간|평일 이용/);
  const parts = schema.properties.outline.properties.parts;
  assert.equal(schema.properties.ideas.maxItems, 0);
  assert.equal(parts.minItems, 1);
  assert.equal(parts.maxItems, 16);
  assert.equal(schema.properties.outline.additionalProperties, false);
  assert.equal(parts.items.additionalProperties, false);
  assert.deepEqual(parts.items.required, ['title', 'start', 'end', 'parent', 'mark', 'comment']);
  assert.equal(parts.items.properties.parent.type, 'integer');
  assert.deepEqual(parts.items.properties.mark.enum, ['none', 'question', 'risk', 'alternative', 'discussion']);
  const boundaryQuotes=Array.from({length:16},(_,i)=>String(i).padStart(2,'0')+'가'.repeat(397)+'\n');
  const boundary = { ...mapped, outline: { title: '가'.repeat(48), parts: Array.from({ length: 16 }, (_, i) => ({
    ...part, title: String(i), start: i, end: i, parent: i < 5 ? i - 1 : -1,
    mark: i < 4 ? 'risk' : 'none', comment: i < 4 ? '가'.repeat(240) : '',
  })) } };
  const output = await f.send(boundary, { ...structured, text: boundaryQuotes.join('') });
  assert.deepEqual(output.outline, { ...boundary.outline,
    parts: boundary.outline.parts.map(({ start, end, ...part }) => ({ ...part, quote:boundaryQuotes[start] })) });
});

test('원문 밖 인용, 순환, 깊이 초과, 편집 명령과 잘못된 주석을 거부한다', async t => {
  const f = await fixture(t);
  const parts = (...parts: unknown[]) => ({ ...mapped, outline: { ...outline, parts } });
  for (const bad of [
    valid, { ...mapped, ideas: valid.ideas }, { ...mapped, ops_json: '[]' },
    { ...mapped, outline: { ...outline, ops: [] } }, { ...mapped, outline: { ...outline, title: '가'.repeat(49) } },
    parts(), parts(...Array(17).fill(part)), parts(...Array(5).fill(outline.parts[1]).map(p => ({ ...p, parent: -1 }))),
    parts(...Array.from({ length: 6 }, (_, i) => ({ ...part, parent: i - 1 }))),
    parts({ ...part, parent: 1 }, { ...part, parent: 0 }),
    ...[{ start: -1 }, { start: 1, end: 0 }, { end: 3 }, { end: 0.5 }, { parent: 0 }, { parent: -2 }, { parent: -0.5 }, { title: '가'.repeat(49) },
      { quote: '야간 대출은 확정했어요.' }, { quote: '야간 대출은 무인함은 보류해요.' }, { quote: input.target.body },
      { quote: ' ' }, { ops: [{ op: 'node.delete' }] }, { mark: 'command' }, { comment: '추가 의견' },
      { mark: 'alternative', comment: ' ' }, { mark: 'risk', comment: '가'.repeat(241) }]
      .map(change => parts({ ...part, ...change })),
  ]) await assert.rejects(f.send(bad, structured), /응답/);
  const quote = '가'.repeat(401);
  await assert.rejects(f.send(parts({ ...part, end: 1 }), { ...structured, text: quote }), /응답/);
});

const flow = {
  steps: [{ actor: '정원사', title: '씨앗 나눔', parts: [0] }, { actor: '이웃', title: '씨앗 심기', parts: [1] }],
  links: [{ from: 0, to: 1, label: '건넨다', basis: 0 }],
};
const garden = { ...structured, text: ' 정원사가 이웃에게 씨앗을 건네요.\r\n이웃이 씨앗을 심어요. 넓게 심을지 촘촘히 심을지 고민해요. ' };

test('가상 정원 메모에서 인용과 논의 표시, 행동 흐름을 한 번에 얻는다', async t => {
  const f = await fixture(t);
  const raw = { ...mapped, reply: '씨앗 나눔을 그렸습니다.', understanding: '간격을 고민합니다.',
    outline: { title: '씨앗 나눔', parts: [
      { ...part, title: '씨앗 나눔' }, { ...part, title: '심을 간격', start: 1, end: 2,
        mark: 'discussion', comment: '어떤 간격이 좋을까요?' },
    ] }, graph: flow };
  const output = await f.send(raw, garden);
  assert.deepEqual(output.graph, flow);
  assert.equal(output.outline?.parts[1].mark, 'discussion');
  assert.equal(output.outline?.parts.map(p => p.quote).join(''), garden.text);
  assert.deepEqual(await f.models(), ['gpt-6.1-terra']);
  const bad = await f.send({ ...raw, graph: { ...flow, links: [{ ...flow.links[0], basis: 2 }] } }, garden);
  assert.deepEqual(bad.outline, output.outline);
  assert.ok(!('graph' in bad));
});

test('기존 파트가 있으면 원문과 파트만 보내고 그래프만 돌려준다', async t => {
  const f = await fixture(t);
  const sourceParts = garden.text.split('\r\n').map((quote, i) => ({
    title: flow.steps[i].title, quote, parent: -1, mark: 'discussion' as const, comment: '비공개 논의', nodeId: '비공개 노드',
  }));
  const data = { ...garden, sourceParts, decisions: [{ title: '비공개 선택', decision: 'keep' as const, comment: '' }] };
  const output = await f.send({ graph: flow }, data);
  assert.deepEqual(output.graph, flow);
  assert.ok(output.reply && output.understanding && !('outline' in output));
  assert.deepEqual(output.ideas, []);
  const { prompt, schema } = await f.read();
  assert.deepEqual(schema.required, ['graph']);
  assert.doesNotMatch(prompt, /비공개|야간 대출|접근성|평일 이용|주말 개관/);
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)), {
    text: garden.text, parts: sourceParts.map(({ title, quote }, index) => ({ index, title, quote })),
  });
  const empty = await f.send({ graph: emptyGraph }, data);
  assert.match(empty.reply, /연결/);
  assert.ok(!('graph' in empty) && !('outline' in empty));
  await assert.rejects(f.send({ graph: flow, outline }, data), /응답/);
  await assert.rejects(f.send({ graph: flow }, { ...data, text: '관련 없는 원문' }), /응답/);
  const missing = await f.generate({ ...data, sourceParts: [] }, new AbortController().signal);
  assert.match(missing.reply, /파트가 없/);
  assert.equal((await f.models()).length, 3);
});

test('긴 한 줄의 이모지를 나누지 않고 인용 범위로만 원문을 복원한다', async t => {
  const f = await fixture(t);
  const text = '나'.repeat(399) + '🌿' + '다'.repeat(398);
  const result = await f.send({ ...mapped, outline: { ...outline, parts: [
    part, { ...part, title: '두 번째 조각', start: 1, end: 1 },
  ] } }, { ...structured, text });
  assert.deepEqual(result.outline?.parts.map(p => p.quote), [text.slice(0, 399), text.slice(399)]);
  assert.deepEqual(JSON.parse((await f.read()).prompt.split('\n').at(-1)).segments,
    [[0, text.slice(0, 399)], [1, text.slice(399)]]);
});

test('앞뒤 조건 누락, 중복 및 거꾸로 인용한 결과를 거부한다',async t=>{
  const f=await fixture(t);
  for(const indices of [[1,1],[0,2],[1,2],[0,1],[2,1,0],[0,0,1,2]]){
    const parts=indices.map((i,n)=>({...part,start:i,end:i,title:'절차'+n}));
    await assert.rejects(f.send({...mapped,outline:{title:'작업',parts}},structured),/응답/);
  }
});

test('긴 최초 구조화는 한 번에 근거를 배정하고 단계 배열 순서만 바로잡는다', async t => {
  const f = await fixture(t);
  const opening = '정원사가 이웃에게 씨앗을 건네요.\n';
  const closing = '이웃이 받은 씨앗을 심어요.';
  const text = opening + ('가'.repeat(399)+'\n').repeat(29) + closing;
  const raw = { ...mapped, outline: { title: '씨앗 나눔', parts: [
    { ...part, title: '씨앗 나눔' }, { ...part, title: '심기', start: 30, end: 30 },
  ] }, graph: { steps: [...flow.steps].reverse(), links: [{ ...flow.links[0], from: 1, to: 0 }] } };
  const result = await f.send(raw, { ...structured, text });
  assert.deepEqual(result.graph, flow);
  assert.deepEqual(result.outline?.parts.map(p=>p.quote), [opening,closing]);
  assert.deepEqual(await f.models(), ['gpt-6.1-terra']);
  const { prompt, schema } = await f.read();
  assert.match(prompt, /주 경로.*먼저/);
  assert.match(prompt, /원문 조각 번호.*사용하지/);
  assert.match(prompt, /일부.*근거/);
  assert.doesNotMatch(prompt, /모든 조각을 빠짐없이/);
  const { steps, links } = schema.properties.graph.properties;
  assert.equal(steps.maxItems, 16);
  assert.equal(links.maxItems, 24);
  assert.equal(steps.items.properties.parts.minItems, 1);
  assert.equal(steps.items.properties.parts.maxItems, 16);
  assert.equal(steps.items.properties.parts.items.minimum, 0);
  assert.equal(links.items.properties.basis.maximum, 15);
  assert.equal(links.items.properties.from.maximum, 15);
  assert.equal(links.items.properties.to.minimum, 0);
  const invalid = await f.send({ ...raw,graph: { ...flow,links: [{ ...flow.links[0],basis: 30 }] } }, { ...structured,text });
  assert.deepEqual(invalid.outline,result.outline);
  assert.equal(invalid.graph,undefined);
  assert.equal((await f.models()).length,2);
});

test('짧은 줄이 많은 12000자를 보존하고 길이 및 파트 상한을 호출 전에 검사한다', async t => {
  const f = await fixture(t);
  const text = '가\n'.repeat(6000);
  const result = await f.send({ ...mapped,outline: { title: '메모',parts:[part] } }, { ...structured,text });
  assert.equal(result.graph,undefined);
  const { prompt } = await f.read();
  const json = prompt.split('\n').at(-1);
  assert.ok(json.length <= 64000);
  const { segments } = JSON.parse(json);
  assert.equal(segments.map(([,s]:[number,string])=>s).join(''),text);
  assert.ok(segments.every(([,s]:[number,string])=>s.length<=400));
  await assert.rejects(f.send(mapped,{ ...structured,text:'나'.repeat(12001) }),/너무 깁니다/);
  const source = { title:'메모',quote:'가',parent:-1,mark:'none' as const,comment:'' };
  await assert.rejects(f.send({ graph:emptyGraph },{ ...structured,text,sourceParts:Array(17).fill(source) }),/응답/);
  assert.equal((await f.models()).length,1);
});

test('흐름이 없는 목록은 그대로 두며 기존 파트 수에 맞춰 인용 범위를 제한한다', async t => {
  const f = await fixture(t);
  const text = '분홍색, 파란색, 보라색';
  const result = await f.send({ ...mapped,outline: { title:'색상',parts:[{ ...part,title:'색상' }] } },{ ...structured,text });
  assert.equal(result.graph,undefined);
  assert.equal(result.outline?.parts[0].quote,text);
  assert.equal((await f.models()).length,1);
  await f.send({ graph:emptyGraph },{ ...structured,text,sourceParts:result.outline!.parts });
  const { properties } = (await f.read()).schema.properties.graph;
  assert.equal(properties.steps.items.properties.parts.maxItems,1);
  assert.equal(properties.links.items.properties.basis.maximum,0);
  assert.equal((await f.models()).length,2);
});

test('같은 요청을 Claude에도 도구 없이 보내고, 막힌 이유만 우리말로 알려 준다', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'aflow-brain-agents-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fake = async (name: string, body: string) => {
    const path = join(dir, name);
    await writeFile(path, '#!' + process.execPath + '\nconst fs=require("node:fs"),args=process.argv.slice(2),prompt=fs.readFileSync(0,"utf8");\nfs.writeFileSync(' +
      JSON.stringify(path + '.json') + ',JSON.stringify({args,prompt}));\nconst answer=' + JSON.stringify(valid) + ';\n' + body, { mode: 0o755 });
    return path;
  };
  const claude = await fake('claude', 'console.log(JSON.stringify({structured_output:answer}));');
  const generate = createBrainGenerator({ executables: { claude }, timeoutMs: 3000 });
  const signal = new AbortController().signal;
  assert.deepEqual(await generate({ ...input, request: { agent: 'claude', model: 'sonnet', effort: 'low', reason: 'board' } }, signal), valid);
  const { args, prompt } = JSON.parse(await readFile(claude + '.json', 'utf8'));
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  assert.equal(args[args.indexOf('--effort') + 1], 'low');
  assert.ok(!args.join(' ').includes('service_tier'));
  assert.match(prompt, /출력 스키마/);
  assert.deepEqual(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2), ['--tools', '']);
  const blocked = await fake('blocked', 'console.error("error: PERMISSION_DENIED 비공개 원문 " + prompt); process.exitCode = 1;');
  await assert.rejects(createBrainGenerator({ executables: { claude: blocked }, timeoutMs: 3000 })(
    { ...input, request: { agent: 'claude', model: '', effort: 'low', reason: 'board' } }, signal), (error: Error) => {
    assert.match(error.message, /^Claude 계정이 요청을 막았습니다/);
    assert.doesNotMatch(error.message, /비공개/);
    return true;
  });
  const limited = await fake('limited', 'console.error("API Error: 429 비공개 원문"); process.exitCode = 1;');
  await assert.rejects(createBrainGenerator({ executables: { claude: limited }, timeoutMs: 3000 })(
    { ...input, request: { agent: 'claude', model: 'opus', effort: 'low', reason: 'board' } }, signal), /^Error: Claude 사용 한도에 닿았습니다/);
  await assert.rejects(createBrainGenerator({ executables: { claude: join(dir, 'none') } })(
    { ...input, request: { agent: 'claude', model: 'opus', effort: 'low', reason: 'board' } }, signal), /찾지 못했습니다/);
});
