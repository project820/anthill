import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyOps, deckIn, workIn, workOfOutput, type FlowNode, type Op, type StepPacket, type TableWork } from '@aflow/core';
import { flawsOf } from './flaws.ts';
import { withLocale } from './language.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

/** A stand-in for the CLI. script sees the whole prompt as said and answers through reply(). */
async function run(t: TestContext, script: string, nodes: (Partial<FlowNode> & { id: string })[], edges: [string, string][]) {
  const dir = await mkdtemp(join(tmpdir(), 'aflow-works-test-')), codex = join(dir, 'codex');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(codex, '#!' + process.execPath + '\nconst fs=require("node:fs"),args=process.argv.slice(2),said=fs.readFileSync(0,"utf8"),log=' + JSON.stringify(join(dir, 'log')) + ';fs.appendFileSync(log,JSON.stringify(said)+"\\n");const reply=(o)=>fs.writeFileSync(args[args.indexOf("-o")+1],JSON.stringify(o));\n' + script, { mode: 0o755 });
  const base = sampleContactFlow(), doc = applyOps(base, [...base.nodes.filter((node) => !['start', 'end'].includes(node.id)).map((node): Op => ({ op: 'node.delete', id: node.id })),
    ...nodes.map((node): Op => ({ op: 'node.add', node: { kind: 'agent', title: node.id, agent: 'codex', model: 'm', ...node } })), ...edges.map(([source, target], i): Op => ({ op: 'edge.add', edge: { id: 'e' + i, source, target } }))]);
  const store = new Store(':memory:');
  store.saveDoc(doc);
  let ended = () => {};
  const over = new Promise<void>((done) => { ended = done; });
  const runner = new Runner(store, { executables: { codex }, onChange: ({ run }) => { if (!['running', 'waiting'].includes(run.status)) ended(); } });
  const { run } = runner.create(doc, {}, 'test');
  runner.startAuto(run.id, ['codex']);
  await over;
  const steps = store.run(run.id)!.steps, asked = (await readFile(join(dir, 'log'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as string);
  await runner.close();
  return { at: (id: string) => steps.find((step) => step.node_id === id)!, asked };
}
const listing = 'const rows=[["가","1"],["나","2"],["다","3"]];if(said.includes("단계: 목록"))reply({blocked:"",title:"목록",about:"",locale:"ko",columns:[{name:"이름",unit:""},{name:"값",unit:""}],rows,chart:{kind:"none",label:0,values:[]},sources:[]});else ';

test('표를 만들고, 다음 단계는 표 전체를 글로 받는다', async (t) => {
  const { at, asked } = await run(t, listing + 'reply({answer:"봤습니다"});', [{ id: '목록', makes: { kind: 'table' } }, { id: '읽기' }], [['start', '목록'], ['목록', '읽기'], ['읽기', 'end']]);
  assert.equal((workIn(at('목록').output) as TableWork).rows.length, 3);
  assert.equal((at('읽기').output as { answer: string }).answer, '봤습니다');
  assert.match(asked[1], /\| 다 \| 3 \|/);
  assert.doesNotMatch(asked[1], /"made"/);
});

test('각 항목의 숫자 관례를 전달하고 실행의 응답 언어를 유지한다', async (t) => {
  const script = `
    const table = (rows, locale) => ({blocked:'', title:'Prices', about:'',
      columns:[{name:'Name',unit:''},{name:'Price',unit:''}], rows,
      chart:{kind:'none',label:0,values:[]}, sources:[], locale});
    if (said.includes('단계: Source')) reply(table([['A','1'],['B','2']], 'en'));
    else if (said.includes('단계: Prices')) reply(table([['Sample','1,234']], said.includes('Name: A') ? 'fr' : 'en'));
    else {
      const locale = /^\\[locale: (fr|en)\\]$/m.exec(said)?.[1];
      reply({answer:locale === 'fr' ? '1.234' : locale === 'en' ? '1234' : 'missing locale'});
    }`;
  const { at, asked } = await withLocale('en', () => run(t, script,
    [{ id: 'Source', makes: { kind: 'table' } }, { id: 'Prices', makes: { kind: 'table' }, each: true }, { id: 'Read', each: true }],
    [['start', 'Source'], ['Source', 'Prices'], ['Prices', 'Read'], ['Read', 'end']]));
  assert.equal(at('Read').status, 'done');
  assert.match((at('Read').output as { answer: string }).answer, /## A\n\n1\.234\n\n## B\n\n1234/);
  const prompts = asked.filter((prompt) => prompt.includes('단계: Read'));
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) assert.match(prompt, /Write your reply .* in English,/);
});

function eachFixture(t: TestContext, count: number, makes?: StepPacket['makes']) {
  const store = new Store(':memory:'), runner = new Runner(store);
  t.after(async () => { await runner.close(); store.close(); });
  const packet: StepPacket = {
    run_id: 'run', node_id: 'step', visit: 1, lease_token: 'lease', lease_until: '', kind: 'agent',
    title: 'Step', instructions: '', locale: 'en', makes, inputs: {}, output_schema: null,
    skills: [], missing_skills: [], tools_allow: [], tools_deny: [], submit_hint: '',
    items: Array.from({ length: count }, (_, i) => ({ title: 'Item ' + (i + 1), text: String(i + 1) })),
  };
  return (agent: Parameters<Runner['oneByOne']>[1]) =>
    runner['oneByOne'](packet, agent, '.', 5000, new AbortController().signal, () => {});
}

test('프랑스어 표 집계에서 40개 제한과 단계 시간 초과를 프랑스어로 안내한다', async (t) => {
  const each = eachFixture(t, 41, { kind: 'table' });
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const { output } = await each(async () => {
    now = 15_000;
    return { raw: '', output: { made: { kind: 'table', locale: 'fr', columns: [{ name: 'Prix', unit: '' }], rows: [['1,234']] } } };
  });
  const work = workIn(output);
  assert.equal(work?.locale, 'fr');
  assert.match(work?.about ?? '', /Seuls les 40 premiers éléments sur 41 ont été traités\./);
  assert.match(work?.about ?? '', /Item 2 \(Le délai de l’étape est dépassé\.\)/);
});

test('카드 집계 한도는 결과 언어를 따르고 혼합 카드의 언어를 보존한다', async (t) => {
  const each = eachFixture(t, 13, { kind: 'cards', ratio: '1:1', engine: 'none' });
  const gather = (mixed: boolean) => each(async ({ item }) => {
    if (item!.at === 3) return { raw: '', error: 'Original error' };
    const locale = mixed && item!.at === 2 ? 'ja' : 'fr';
    return { raw: '', output: { made: { kind: 'cards', ratio: '1:1', locale, items: [{ title: item!.title, body: 'Original 1,234' }] } } };
  });
  const french = (await gather(false)).output as { note: string };
  assert.equal(deckIn(french)?.locale, 'fr');
  assert.match(french.note, /^Seuls les 12 premiers éléments sur 13 ont été traités\. Éléments non terminés\s+: 1\.$/);

  const mixed = (await gather(true)).output as { note: string };
  const deck = deckIn(mixed)!;
  assert.equal(deck.locale, 'en');
  assert.equal(deck.items.length, 11);
  assert.deepEqual(deck.items.slice(0, 2).map(({ locale, body }) => [locale, body]), [['fr', 'Original 1,234'], ['ja', 'Original 1,234']]);
  assert.match(mixed.note, /^Only the first 12 of 13 items were processed\. Items not completed: 1\.$/);
});

test('목록의 항목마다 따로 묻고, 하나가 실패해도 나머지를 모은다', async (t) => {
  const { at, asked } = await run(t, listing + 'if(said.includes("이름: 나"))process.exit(1);else reply({answer:said.includes("이름: 가")?"가의 글":"다의 글"});', [{ id: '목록', makes: { kind: 'table' } }, { id: '쓰기', each: true }], [['start', '목록'], ['목록', '쓰기'], ['쓰기', 'end']]);
  const { answer } = at('쓰기').output as { answer: string };
  assert.match(answer, /3개 가운데 1개는 하지 못했습니다: 나[\s\S]*## 가\n\n가의 글[\s\S]*## 다\n\n다의 글/);
  // 하나씩 한 번, 실패한 것은 한 번 더.
  assert.equal(asked.length, 1 + 3 + 1);
});

test('나눌 목록이 없으면 이유를 알리고 멈춘다', async (t) => {
  const { at } = await run(t, 'reply({answer:""});', [{ id: '쓰기', each: true }], [['start', '쓰기'], ['쓰기', 'end']]);
  assert.equal(at('쓰기').status, 'failed');
  assert.match(at('쓰기').error!, /나눌 목록을 찾지 못했습니다/);
});

test('흠이 있는 파일은 한 번 돌려보내고, 그래도 남으면 결과에 적는다', async (t) => {
  const files = (list: string) => 'reply({blocked:"",title:"",about:"세 파일을 담았습니다.",locale:"ko",files:' + list + '});';
  const node = { id: '파일', makes: { kind: 'files' as const }, body: 'a.json과 b.md를 만드세요.' };
  const mended = await run(t, 'if(said.includes("고칠 곳이 있습니다"))' + files('[{path:"a.json",text:"{}"},{path:"b.md",text:"글"}]') + 'else ' + files('[{path:"a.json",text:"{"}]'), [node], [['start', '파일'], ['파일', 'end']]);
  assert.equal(mended.asked.length, 2);
  assert.match(mended.asked[1], /b\.md 파일이 없습니다[\s\S]*a\.json: JSON 형식이 깨졌습니다/);
  assert.doesNotMatch((mended.at('파일').output as { answer: string }).answer, /확인할 점/);
  const broken = await run(t, files('[{path:"a.json",text:"{"}]'), [node], [['start', '파일'], ['파일', 'end']]);
  assert.match((broken.at('파일').output as { answer: string }).answer, /확인할 점: b\.md 파일이 없습니다\. a\.json: JSON/);
});

test('빈칸을 따옴표로 적은 답은 실패가 아니고, 이유를 적은 답은 실패다', async (t) => {
  const said = (blocked: string) => 'reply(' + JSON.stringify({ blocked, title: '', about: '', locale: 'ko', files: [{ path: 'a.txt', text: '글' }] }) + ');', node = { id: '파일', makes: { kind: 'files' as const } };
  assert.equal((await run(t, said('""'), [node], [['start', '파일'], ['파일', 'end']])).at('파일').status, 'done');
  assert.match((await run(t, said('자료가 없습니다.'), [node], [['start', '파일'], ['파일', 'end']])).at('파일').error!, /자료가 없습니다/);
});

test('만든 것의 흠을 실행하지 않고 찾는다', () => {
  const page = (html: string) => flawsOf(workOfOutput({ title: '', about: '', html }, 'page')!, ''), files = (path: string, text: string, asked = '') => flawsOf(workOfOutput({ title: '', about: '', files: [{ path, text }] }, 'files')!, asked);
  assert.deepEqual(page('<p>x</p><script>let a=1;</script><script type="application/json">{oops</script>'), []);
  assert.match(page('<script>let a=;</script>').join(), /문법 오류/);
  assert.match(page('<script>let a=1;').join(), /끊겼습니다/);
  assert.match(page('<script src="https://cdn.x/y.js"></script>').join(), /외부 스크립트/);
  assert.match(files('a.ics', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VCALENDAR').join(), /끝까지/);
  assert.deepEqual(files('a.ics', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n', '일정을 .ics로 내세요'), []);
  assert.deepEqual(files('a.py', 'print(1)', 'main.py와 설정 .yaml'), ['main.py 파일이 없습니다', '.yaml 파일이 없습니다']);
});
