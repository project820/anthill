/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, lint, normalizeEdge, normalizeNode, type FlowDoc } from '@aflow/core';
import { ApiError } from './api.ts';
import {
  appendIdeaSource, blankTopics, ideaSources, isStarterTitle, newIdea, readIdeaSources, ideaText, updateIdeaText,
  flowSourceStatus, loadFlowSource, newFlowIdea, readFlowSource,
} from './ideaTools.ts';

test('editing a note preserves references and removing only a reference preserves exact whitespace',()=>{
  const original='내용  \r\n둘째 줄  \r\n\r\n';
  const ref={flowId:'origin',nodeId:'source',rev:8,title:'검토 규칙'};
  const stored=appendIdeaSource(original,ref);
  assert.equal(ideaText(stored),original);
  assert.equal(updateIdeaText(stored,ideaText(stored),0),original);
  const changed=updateIdeaText(stored,'수정한 메모');
  assert.equal(ideaText(changed),'수정한 메모');
  assert.deepEqual(readIdeaSources(changed),[ref]);
  assert.equal(ideaText('<!-- anthill:source bad -->'),'<!-- anthill:source bad -->');
});

function fixture(): FlowDoc {
  return {
    flow: { id: 'idea', title: '보드', rev: 2, mode: 'concept', layout: 'LR', created_at: '', updated_at: '' },
    nodes: [
      normalizeNode({ id: 'outside', title: '밖' }),
      normalizeNode({ id: 'group', title: '그룹', kind: 'group', inputs: [{ id: 'entry', label: '입구' }],
        outputs: [{ id: 'exit', label: '출구' }] }),
      normalizeNode({ id: 'inside', title: '안', group: 'group', body: '사용자 메모' }),
      normalizeNode({ id: 'stock', title: '재사용', group: 'group', inputs: [{ id: 'stock-in', label: '입력' }],
        outputs: [{ id: 'stock-out', label: '출력' }] }),
      normalizeNode({ id: 'warehouse', group: 'group' }),
      normalizeNode({ id: 'loose', title: '보관' }),
    ],
    edges: [
      normalizeEdge({ id: 'outside-in', source: 'outside', target: 'group', target_port: 'entry' }),
      normalizeEdge({ id: 'inside-in', source: 'group', target: 'inside', source_port: 'entry', label: '조건',
        description: '선 메모', when: 'chosen', style: { pattern: 'dashed' } }),
      normalizeEdge({ id: 'inside-out', source: 'inside', target: 'group', target_port: 'exit' }),
      normalizeEdge({ id: 'outside-out', source: 'group', target: 'outside', source_port: 'exit' }),
      normalizeEdge({ id: 'relation', source: 'inside', target: 'warehouse' }),
    ],
  };
}

test('blank topics preserve authored names and nodes with other saved content', () => {
  const doc = fixture();
  const titles = ['주제', '새 보드', 'Topic', 'New board', 'テーマ', '新規ボード', '主题', '新建看板',
    '主題', '新增看板', 'Tema', 'Nuevo tablero', 'Sujet', 'Nouveau tableau'];
  doc.nodes.push(...titles.map((title, i) => normalizeNode({ id: 'named' + i, title })));
  doc.nodes.push(
    normalizeNode({ id: 'empty' }),
    normalizeNode({ id: 'answer', answer: '원문' }),
    normalizeNode({ id: 'displayTitle', displayTitle: '원문' }),
    normalizeNode({ id: 'control', control: { kind: 'text' } }),
    normalizeNode({ id: 'related', parent: 'outside' }),
    normalizeNode({ id: 'whitespace', body: '  ' }),
  );
  assert.deepEqual(blankTopics(doc), ['empty']);
});

test('the name a new board gives its only node is recognized in every app language', () => {
  for (const title of ['', ' ', '주제', '새 보드', 'Topic', 'New board', 'テーマ', '新しいボード', '主题', '新建看板',
    '主題', '新增看板', 'Tema', 'Nuevo tablero', 'Sujet', 'Nouveau tableau']) assert.equal(isStarterTitle(title), true, title);
  for (const title of ['가을 신제품', '새 보드 만들기', 'New board of directors']) assert.equal(isStarterTitle(title), false, title);
});

test('new ideas are standalone, and source references are limited to a safe snapshot', () => {
  const doc = fixture();
  const source = fixture();
  source.flow = { ...source.flow, id: 'original', rev: 10 };
  source.nodes = [
    normalizeNode({ id: 'initial', kind: 'task', title: '납품 확인', body: '/Users/example/private.md',
      run: ['exec', '--secret=abcdef'], rule: 'inputs.token', skills: ['internal'] }),
    normalizeNode({ id: 'private', title: 'Run /Users/example/private.md sk-1234567890' }),
    normalizeNode({ id: '/Users/private', title: 'Invalid id' }),
  ];
  const references = ideaSources(source, 'original', doc.flow.id);
  assert.deepEqual(references, [
    { flowId: 'original', nodeId: 'initial', rev: 10, title: '납품 확인' },
    { flowId: 'original', nodeId: 'private', rev: 10, title: '제목 숨김' },
  ]);
  assert.deepEqual(ideaSources(source, 'missing', doc.flow.id), []);
  assert.deepEqual(ideaSources(source, 'original', 'original'), []);
  const original = '  내 메모\r\n<!-- anthill:source {malformed} -->\n';
  const body = appendIdeaSource(original, references[0]);
  assert.ok(body.startsWith(original));
  assert.equal(appendIdeaSource(body, references[0]), body);
  assert.deepEqual(readIdeaSources(body), [references[0]]);
  const markup = { ...references[0], nodeId: 'markup', title: '검토 --> <원문>' };
  assert.deepEqual(readIdeaSources(appendIdeaSource('', markup)), [markup]);

  const idea = newIdea(doc, '  메모 초안  ')!;
  const added = applyOps(doc, idea.ops);
  assert.equal(added.nodes.find(({ id }) => id === idea.id)?.title, '메모 초안');
  assert.deepEqual(added.edges, doc.edges);
  assert.equal(newIdea(doc, '   '), null);
  const copied = newIdea(doc, references[0].title, references[0])!;
  const stored = applyOps(doc, copied.ops).nodes.find(({ id }) => id === copied.id)!;
  assert.deepEqual(readIdeaSources(stored.body), [references[0]]);
  assert.match(JSON.stringify(stored), /납품 확인/);
  assert.doesNotMatch(JSON.stringify(stored), /Users\/example|--secret|inputs\.token|internal|\bexec\b/);
  assert.equal(stored.kind, 'draft');
  assert.equal(stored.parent, null);
  assert.equal(stored.group, undefined);
});

test('idea editing does not apply on an agentic board', () => {
  const doc = applyOps(fixture(), [{ op: 'flow.update', set: { mode: 'agentic' } }]);
  assert.equal(newIdea(doc, '메모'), null);
});

import {titleEdit,titleKey} from './canvasKeys.ts';
test('A3 F2 remote rename + Tab preserves the remote value and concurrent input',()=>{
  assert.equal(titleKey({key:'Tab'},{value:'처음',selectionStart:0,selectionEnd:2},'rename'),'child');
  assert.equal(titleEdit('처음','원격','처음'),null);
  assert.equal(titleEdit('처음','원격','입력'),false);
  assert.equal(titleEdit('처음','처음','입력'),'입력');
  assert.equal(titleEdit('처음','입력','입력'),null);
});

import {draftKey,readDraft,clearSent} from './labDraft.ts';
test('B14 target-scoped drafts survive tab changes and ignore late confirmation of older drafts',()=>{
  const data=new Map<string,string>();
  const storage={getItem:(key:string)=>data.get(key)??null,removeItem:(key:string)=>{data.delete(key);}};
  const p={type:'node' as const,id:'order'};
  const key=draftKey('quote',p,'decision');
  const draft={text:'보존 확인용 초안',stamp:'old'};
  data.set(key,JSON.stringify(draft));
  assert.deepEqual(readDraft(storage,key),draft);
  for(const other of [draftKey('quote',p,'ask'),draftKey('quote',{...p,type:'edge'},'decision'),draftKey('source',p,'decision')])
    assert.equal(readDraft(storage,other).text,'');
  data.set(key,JSON.stringify({...draft,text:'새 초안'}));
  assert.equal(clearSent(storage,key,draft),false);
  assert.equal(clearSent(storage,key,readDraft(storage,key)),true);
  assert.equal(data.size,0);
});

test('editing or unlinking a node reference keeps the whole flow hidden and intact', () => {
  const marker = '<!-- anthill:source-flow {"flowId":"origin","rev":8,"title":"검토","nodeCount":2,"edgeCount":1} -->';
  const original = '메모  \r\n\r\n';
  const ref = { flowId: 'origin', nodeId: 'a', title: '시작', rev: 8 };
  const body = appendIdeaSource(original + '\n\n' + marker, ref);
  assert.equal(ideaText(body), original);
  assert.deepEqual(readIdeaSources(body), [ref]);
  const edited = updateIdeaText(body, '수정');
  assert.equal(ideaText(edited), '수정');
  assert.deepEqual(readIdeaSources(edited), [ref]);
  assert.equal(updateIdeaText(edited, '', 0), marker);
  const pasted = updateIdeaText(edited, '붙여넣기\n\n' + marker.replace('origin', 'other'));
  assert.equal(ideaText(pasted), '붙여넣기');
  assert.equal(readFlowSource(pasted)?.flowId, 'origin');
  for (const invalid of [marker.replace('origin', '../origin'), marker.replace('"nodeCount":2', '"nodeCount":-1'), '<!-- anthill:source-flow bad -->']) {
    assert.equal(ideaText(invalid), invalid);
    assert.equal(updateIdeaText(invalid, '수정'), '수정');
  }
});

function sourceFixture(): FlowDoc {
  return {
    flow: { ...fixture().flow, id: 'workflow', title: '검토 --> <확인>', mode: 'agentic', rev: 7 },
    nodes: [
      normalizeNode({ id: 'first', title: '시작', kind: 'task', run: ['fake-command'], body: '원본 본문', skills: ['hidden'] }),
      normalizeNode({ id: 'last', title: '끝', kind: 'end' }),
    ],
    edges: [normalizeEdge({ id: 'path', source: 'first', target: 'last', when: 'private-condition' })],
  };
}

const snapshot = { flowId: 'workflow', title: '검토 --> <확인>', rev: 7, nodeCount: 2, edgeCount: 1 };

test('flow preview is a safe summary and a flow node carries no executable data', async () => {
  const doc = fixture(), original = sourceFixture();
  const preview = await loadFlowSource(async () => ({ doc: original }), 'workflow', doc.flow.id);
  assert.deepEqual(preview, { status: 'ready', source: snapshot });
  const extra = { ...snapshot, run: ['fake-command'] };
  const created = newFlowIdea(doc, extra)!;
  assert.equal(created.ops.length, 1);
  const next = applyOps(doc, created.ops);
  const saved = next.nodes.at(-1)!;
  assert.equal(saved.kind, 'draft');
  assert.equal(saved.id, created.id);
  assert.match(saved.title, /검토/);
  assert.deepEqual(readFlowSource(saved.body), snapshot);
  assert.deepEqual(readIdeaSources(saved.body), []);
  assert.equal(ideaText(saved.body), '');
  assert.doesNotMatch(JSON.stringify(created), /fake-command|원본 본문|hidden|private-condition/);
  assert.doesNotMatch(saved.body, /--> <확인>/);
  assert.deepEqual(next.edges, doc.edges);
  assert.equal(newFlowIdea(original, { ...snapshot, flowId: 'other' }), null);
  assert.equal(newFlowIdea(doc, { ...snapshot, flowId: 'idea' }), null);
  assert.equal(newFlowIdea(doc, { ...snapshot, flowId: '../unsafe' }), null);
  original.flow.title = '가상 /Users/example/private';
  assert.deepEqual(await loadFlowSource(async () => ({ doc: original }), 'workflow', 'idea', true), {
    status: 'ready', source: { ...snapshot, title: '제목 숨김' }, references: [
      { flowId: 'workflow', nodeId: 'first', rev: 7, title: '시작' },
      { flowId: 'workflow', nodeId: 'last', rev: 7, title: '끝' },
    ],
  });
});

test('a newer flow is distinct from a missing, forbidden, mismatched or unreachable flow', async () => {
  const doc = sourceFixture();
  const load = () => loadFlowSource(async () => ({ doc }), 'workflow', 'idea');
  assert.equal(flowSourceStatus(snapshot, await load()), 'current');
  doc.flow.rev++;
  assert.equal(flowSourceStatus(snapshot, await load()), 'updated');
  doc.flow.id = 'wrong';
  assert.equal(flowSourceStatus(snapshot, await load()), 'error');
  for (const [code, expected] of [[404, 'missing'], [403, 'forbidden'], [500, 'error']] as const) {
    const response = await loadFlowSource(async () => { throw new ApiError(code, '가상 오류'); }, 'workflow', 'idea');
    assert.equal(flowSourceStatus(snapshot, response), expected);
  }
});
