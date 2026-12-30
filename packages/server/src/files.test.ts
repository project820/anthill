import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { applyOps, deckIn, runView, type FlowNode, type Op } from '@aflow/core';
import { wordsOf } from './file-words.ts';
import { FileStore, shownAs } from './files.ts';
import { flawsOf } from './flaws.ts';
import type { PaintOptions } from './images.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2000, 7)]);
const folder = async (t: TestContext) => { const dir = await mkdtemp(join(tmpdir(), 'aflow-files-test-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; };
const take = (store: FileStore, bytes: Buffer | string, name: string) => store.take((async function* () { yield Buffer.from(bytes as string); })(), name);
function zip(files: Record<string, string>, flags = 0x800) {
  const parts: Buffer[] = [], index: Buffer[] = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const label = Buffer.from(name), body = deflateRawSync(text), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(flags, 6); head.writeUInt16LE(8, 8); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(Buffer.byteLength(text), 22); head.writeUInt16LE(label.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(flags, 8); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, label, body); index.push(entry, label); at += head.length + label.length + body.length;
  }
  const end = Buffer.alloc(22), size = index.reduce((n, b) => n + b.length, 0), many = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(many, 8); end.writeUInt16LE(many, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...index, end]);
}

test('글, 표, 압축, 예전 한글 글자를 읽고, 못 읽는 것은 넣을 때 알린다', async (t) => {
  const store = new FileStore(await folder(t)), read = async (bytes: Buffer | string, name: string) => { const ref = await take(store, bytes, name); return { ref, ...await store.read(ref.id, name) }; };
  assert.equal((await read(Buffer.from([0xb0, 0xa1, 0xb3, 0xaa]), 'old.txt')).text, '가나');
  const sheet = await read(zip({ 'xl/workbook.xml': '<sheets><sheet name="매출" r:id="r1"/></sheets>', 'xl/_rels/workbook.xml.rels': '<Relationship Id="r1" Target="worksheets/sheet1.xml"/>', 'xl/styles.xml': '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>', 'xl/sharedStrings.xml': '<si><t>월 &amp; 일</t></si>',
    'xl/worksheets/sheet1.xml': '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>5</v></c></row><row r="2"><c r="A2" s="1"><v>46000</v></c></row>' }), 'a.xlsx');
  assert.match(sheet.text!, /시트: 매출[\s\S]*월 & 일,,5\n2025-12-09/);
  const packed = await read(gzipSync('설정 = 1'), 'a.gz');
  assert.equal(packed.text, '설정 = 1');
  assert.match((await read(zip({ 'src/main.py': 'print(1)', 'node_modules/x.js': '숨김' }), 'code.zip')).text!, /===== src\/main\.py =====\nprint\(1\)$/);
  const binary = await read(Buffer.from([1, 0, 2, 0, 3, 0, 250, 0]), 'x.bin');
  assert.deepEqual([binary.ref.reads, binary.text, binary.pictures], ['none', undefined, []]);
  assert.match(binary.ref.note!, /찾지 못했습니다/);
  assert.match((await read(zip({ 'word/document.xml': '<w:p/>' }, 0x801), 'locked.docx')).ref.note!, /암호/);
  assert.equal((await read(png, '사진.txt')).ref.type, 'image/png');
});
test('작은 압축이 끝없이 커지거나 이름이 폴더 밖을 가리켜도 밖으로 새지 않는다', async (t) => {
  const dir = await folder(t), store = new FileStore(dir);
  const ref = await take(store, zip({ '../../escape.txt': 'x', 'big.txt': 'a'.repeat(90 * 1024 * 1024) }), '../../../bomb.zip');
  assert.equal(ref.name, '.. .. .. bomb.zip');
  assert.ok(((await store.read(ref.id, ref.name)).text ?? '').length < 2_100_000);
  assert.match(ref.note!, /1개는 너무 크거나/);
  assert.equal((await take(store, 'BMW 320', '차.txt')).reads, 'text');
  await assert.rejects(readFile(join(dir, '../../escape.txt')));
  assert.throws(() => store.path('../x'));
  assert.equal(shownAs('image/svg+xml'), 'application/octet-stream');
  assert.equal(shownAs('text/html'), 'application/octet-stream');
  assert.equal(wordsOf(Buffer.from('a\0b')), undefined);
});

test('일부러 어렵게 만든 문서는 서버를 붙잡지 못하고, 이름만 바꾼 파일은 도구로 열리지 않는다', async (t) => {
  const store = new FileStore(await folder(t));
  let beats = 0; const beat = setInterval(() => beats++, 20); t.after(() => clearInterval(beat));
  const began = Date.now(), hard = await take(store, zip({ 'word/document.xml': '<w:tr '.repeat(400_000) }), 'hard.docx');
  assert.ok(Date.now() - began < 40_000);
  assert.ok(beats > Math.min(5, (Date.now() - began) / 200), '읽는 동안에도 서버가 돈다');
  assert.ok(hard.reads);
  const list = await take(store, "ffconcat version 1.0\nfile '/etc/hosts'", 'x.mp4');
  assert.deepEqual([list.reads, list.type], ['text', 'text/plain']);
  const loop = Buffer.alloc(4096); Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(loop); loop.writeUInt16LE(2, 30); loop.writeUInt16LE(6, 32);
  assert.equal((await take(store, loop, 'loop.hwp')).reads, 'none');
});

/** A stand-in for the CLI that keeps what it was told and with which pictures. */
async function run(t: TestContext, script: string, nodes: (Partial<FlowNode> & { id: string })[], edges: [string, string][]) {
  const dir = await folder(t), codex = join(dir, 'codex'), files = new FileStore(join(dir, 'files')), painted: { scene: string; ratio: string; refs: PaintOptions['refs'] }[] = [];
  await writeFile(codex, '#!' + process.execPath + '\nconst fs=require("node:fs"),args=process.argv.slice(2),said=fs.readFileSync(0,"utf8"),shown=args.flatMap((a,i)=>a==="-i"?[args[i+1]]:[]);fs.appendFileSync(' + JSON.stringify(join(dir, 'log')) + ',JSON.stringify({said,shown})+"\\n");const reply=(o)=>fs.writeFileSync(args[args.indexOf("-o")+1],JSON.stringify(o));\n' + script, { mode: 0o755 });
  const photo = await take(files, png, '얼굴.png'), other = await take(files, Buffer.concat([png, png]), '옷.png'), words = await take(files, '예산은 50만 원', '메모.txt'), known = { photo, other, words };
  const base = sampleContactFlow(), doc = runView(applyOps(base, [...base.nodes.filter((node) => !['start', 'end'].includes(node.id)).map((node): Op => ({ op: 'node.delete', id: node.id })),
    ...nodes.map(({ files: wanted, ...node }): Op => ({ op: 'node.add', node: { kind: 'agent', title: node.id, agent: 'codex', model: 'm', ...node, ...(wanted && { files: (wanted as unknown as (keyof typeof known)[]).map((name) => known[name]) }) } })), ...edges.map(([source, target], i): Op => ({ op: 'edge.add', edge: { id: 'e' + i, source, target } }))]));
  const store = new Store(':memory:'); store.saveDoc(doc);
  let ended = () => {}; const over = new Promise<void>((done) => { ended = done; });
  const paint = async (scene: string, ratio: string, { refs }: PaintOptions) => { painted.push({ scene, ratio, refs }); return png; };
  const runner = new Runner(store, { executables: { codex }, files, imagesDir: join(dir, 'images'), painters: { codex: paint, grok: paint }, onChange: ({ run }) => { if (!['running', 'waiting'].includes(run.status)) ended(); } });
  const { run } = runner.create(doc, {}, 'test'); runner.startAuto(run.id, ['codex']); await over;
  const steps = store.run(run.id)!.steps, asked = (await readFile(join(dir, 'log'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { said: string; shown: string[] });
  await runner.close();
  return { at: (id: string) => steps.find((step) => step.node_id === id)!, asked, painted };
}
const names = (value: string[]) => value as unknown as FlowNode['files'];
const cards = 'reply({blocked:"",locale:"ko",accent:"",style:"",cards:[{kicker:"",title:"그림",body:"",source:"",scene:said.includes("이번에 만들 값")?said.match(/은\\(는\\) "(.+?)"/)[1]:"a room"}]});';
const input = (id: string, more: Partial<FlowNode>) => ({ id, kind: 'note' as const, answer: '', ...more });
const makes = { kind: 'images', ratio: '1:1', engine: 'grok' } as const;

test('파일의 글과 그림이 다음 단계에 가고, 그림 단계는 이어진 사진을 참조로 받는다', async (t) => {
  const { asked, painted, at } = await run(t, 'if(said.includes("단계: 읽기"))reply({answer:"읽었습니다"});else ' + cards, [input('자료', { files: names(['photo', 'words']) }), { id: '읽기' }, { id: '그리기', makes }, { id: '다시', makes }],
    [['start', '자료'], ['자료', '읽기'], ['읽기', '그리기'], ['그리기', '다시'], ['다시', 'end']]);
  assert.match(asked[0].said, /얼굴\.png[\s\S]*첨부한 그림 1번[\s\S]*메모\.txt[\s\S]*예산은 50만 원/);
  assert.equal(asked[0].shown.length, 1);
  // 한 단계 건너 있는 사진도, 더 가까운 그림이 없으면 참조가 된다. 바로 앞에서 그린 그림이 있으면 그것이 참조다.
  assert.deepEqual(painted.map(({ refs }) => refs?.map(({ name }) => name)), [['얼굴.png'], ['1. 그림']]);
  assert.ok(deckIn(at('다시').output)?.items[0].image);
});
test('파일만 여럿이면 파일마다 따로 하고, 저마다 제 파일만 본다', async (t) => {
  const { asked } = await run(t, 'reply({answer:"예"});', [input('사진들', { files: names(['photo', 'other']) }), { id: '보기', each: true }], [['start', '사진들'], ['사진들', '보기'], ['보기', 'end']]);
  assert.deepEqual(asked.map(({ said, shown }) => [shown.length, said.includes('얼굴.png'), said.includes('옷.png')]).sort(), [[1, false, true], [1, true, false]]);
});
test('파일에 적힌 말은 제 자리를 끝내지 못하고, 그림 엔진은 파일 이름을 지시로 받지 않는다', async (t) => {
  const { asked } = await run(t, 'reply({answer:"예"});', [input('자료', { files: names(['words']) }), { id: '보기' }], [['start', '자료'], ['자료', '보기'], ['보기', 'end']]);
  const mark = /\[(파일-[a-f0-9-]+) 시작\]\n예산은 50만 원\n\[\1 끝\]/.exec(asked[0].said);
  assert.ok(mark);
});
test('고른 비율로 그리고, 값마다 따로일 때는 그 값만 고른 것처럼 전한다', async (t) => {
  const pick = (names: string[], picked: number[], each = false) => ({ kind: 'pick' as const, options: names.map((name) => ({ name })), picked, ...(each && { many: true, each }) });
  const { asked, painted } = await run(t, cards, [input('비율', { answer: '9:16', control: pick(['1:1', '9:16'], [1]) }), input('장소', { answer: '1. 바다\n2. 산', control: pick(['바다', '산'], [0, 1], true) }), { id: '그리기', makes, each: true, join: 'all' }],
    [['start', '비율'], ['start', '장소'], ['비율', '그리기'], ['장소', '그리기'], ['그리기', 'end']]);
  assert.deepEqual(painted.map(({ scene, ratio }) => [scene, ratio]).sort(), [['바다', '9:16'], ['산', '9:16']]);
  assert.ok(asked.every(({ said }) => !said.includes('1. 바다')));
});
test('받은 파일의 이름은 만들 파일로 치지 않는다', () => {
  const work = { kind: 'files' as const, title: '', about: '', files: [{ path: '결과.docx', text: '글' }] };
  assert.deepEqual(flawsOf(work, '자료.xlsx를 읽고 결과.docx를 만들어 줘', ['자료.xlsx']), []);
  assert.match(flawsOf(work, '요약.pdf도 만들어 줘').join(), /요약\.pdf 파일이 없습니다/);
});
