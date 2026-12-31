import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, applyOps, normalizeEdge, normalizeNode, tr, type FlowDoc } from '@aflow/core';
import catalog from '../../core/src/locales/canvas.ts';
import { BoardLinkPicker } from './BoardLinkPicker.tsx';
import { numberedPort, insertNode, portCaption } from './diagram.ts';
import { resultPortOps, parseSchema } from './field-values.ts';
import { wrapNodes } from './groupEdit.ts';
import { getAppLocale, setAppLocale, ui } from './i18n.ts';
import { changePort } from './portCommands.ts';
import { quickNodeInput, quickNodeRequest } from './quickInput.ts';
import { ConflictField, fieldConflicts, fieldKey, TitleConflictScope } from './titleConflicts.tsx';
import { EditableField } from './StylePanel.tsx';
import { touched } from './shelf.ts';
import { wireChoices } from './wireDrop.ts';

const board: FlowDoc = {
  flow: { id:'board', title:'제목', rev:7, layout:'LR', created_at:'', updated_at:'' },
  nodes: [
    normalizeNode({id:'source',kind:'approval',title:'새 노드',body:'원문 {0}'}),
    normalizeNode({id:'target',title:'보드',inputs:[{id:'custom',label:'입력 1',labelLiteral:true},{id:'blank',label:''}]}),
  ],
  edges: [normalizeEdge({id:'saved',source:'source',target:'target',when:'approved',label:'보존할 선'})],
};

test('canvas catalog covers seven display variants and preserves interpolation and command tokens', () => {
  const substitutions = (text:string) => (text.match(/\{\d+\}/g)??[]).sort();
  for (const [source, translations] of Object.entries(catalog)) {
    assert.equal(translations.length, 6, source);
    for (const text of translations) {
      assert.ok(text.trim(), source);
      assert.deepEqual(substitutions(text), substitutions(source), source);
    }
  }
  const key = 'Anthill 보드 {0}를 함께 보자. follow: true를 넣은 board_sync로 시작하고, 이후 단순 추가는 node_add, 수정은 quick_edit 한 번으로 처리해 줘. 연동 단계만 만들 때는 외부 조회 없이 편집만 해 줘.';
  for (const locale of appLocales) {
    const prompt = tr(locale, key, 'source_{0}_$&');
    for (const token of ['source_{0}_$&','board_sync','follow: true','node_add','quick_edit']) assert.ok(prompt.includes(token), locale);
    if (locale!=='ko') assert.doesNotMatch(prompt, /[가-힣]/u, locale);
  }
});

test('language changes localize new titles and port display without rewriting existing content or approval conditions', () => {
  const previous = getAppLocale(), before = structuredClone(board);
  try {
    for (const [index,locale] of appLocales.entries()) {
      setAppLocale(locale);
      const created = insertNode(board,null,{x:20,y:20});
      const after = applyOps(board,created.ops);
      assert.equal(after.nodes.at(-1)?.title, index===0?'새 노드':catalog['새 노드'][index-1],locale);
      assert.equal(after.nodes[0].title,'새 노드');
      const wrapped=wrapNodes(board,['target'],'새 그룹');
      assert.ok('ops' in wrapped);
      assert.equal(applyOps(board,wrapped.ops).nodes.find(node=>node.id===wrapped.id)?.title,'새 그룹');

      const withOutcomes = applyOps(board,resultPortOps(board,board.nodes[0],['approved','rejected']));
      assert.deepEqual(withOutcomes.nodes[0].outputs?.map(port=>port.when),['approved','rejected']);
      assert.equal(withOutcomes.edges[0].when,'approved');
      assert.equal(withOutcomes.edges[0].label,'보존할 선');
      const changed = changePort(withOutcomes,'source','outputs',{kind:'rename',id:withOutcomes.nodes[0].outputs![0].id,label:'원문 {0}'});
      assert.ok(changed.ops);
      const renamed = applyOps(withOutcomes,changed.ops);
      assert.equal(renamed.nodes[0].outputs![0].label,'원문 {0}');
      assert.equal(renamed.nodes[0].outputs![0].when,'approved');
      assert.equal(renamed.edges[0].when,'approved');
      assert.deepEqual(board,before);
    }
  } finally { setAppLocale(previous); }
});

test('connection choices retain raw labels, while blank labels follow the active language', () => {
  const result=wireChoices({...board,edges:[]},{fixed:{nodeId:'source',handleId:null,type:'source'}},'target');
  assert.ok('choices' in result);
  assert.equal(result.choices[0].label,'입력 1');
  assert.equal(result.choices[0].fallback,undefined);
  assert.deepEqual(result.choices[1].fallback,{list:'inputs',index:2});
  const previous=getAppLocale();
  try {
    setAppLocale('fr');
    assert.equal(numberedPort(result.choices[1].fallback!.list,2),'Entrée 2');
    assert.equal(result.choices[1].connection.targetHandle,'blank');
    assert.equal(result.choices[1].connection.source,'source');
    const added = changePort(board,'source','inputs',{kind:'add'});
    assert.ok(added.ops);
    const withPort = applyOps(board,added.ops), port=withPort.nodes[0].inputs![0];
    assert.equal(port.label,'입력 1');
    assert.equal(portCaption(port,'inputs',1),'Entrée 1');
    setAppLocale('ja');
    assert.equal(portCaption(port,'inputs',1),'入力 1');
    const named = changePort(withPort,'source','inputs',{kind:'rename',id:port.id,label:'입력 1'});
    assert.ok(named.ops);
    assert.equal(portCaption(applyOps(withPort,named.ops).nodes[0].inputs![0],'inputs',1),'입력 1');
  } finally { setAppLocale(previous); }
});

test('localized conflict labels recover the same draft and preserve a literal title', () => {
  const previous=getAppLocale(), scope={flowId:'fixture',nodeId:'node'}, key=fieldKey(scope,'제목')!;
  fieldConflicts.set(key,'未確定 {0}');
  try {
    for(const locale of appLocales) {
      setAppLocale(locale);
      const html=renderToStaticMarkup(createElement(TitleConflictScope,scope,
        createElement(ConflictField,{source:'제목',children:createElement(EditableField,{label:ui('제목'),value:'새 노드',save:()=>assert.fail()})})));
      assert.match(html,/value="未確定 \{0\}"/);
      assert.equal(fieldConflicts.get(key),'未確定 {0}');
    }
  } finally { fieldConflicts.delete(key);setAppLocale(previous); }
});

test('board picker and validation change language while preserving titles, ids, and schema paths', () => {
  const previous=getAppLocale();
  try {
    setAppLocale('fr');
    const html=renderToStaticMarkup(createElement(BoardLinkPicker,{
      boards:[{id:'ko-board',title:'새 노드'}],current:'board',blocked:new Map(),pick:()=>assert.fail(),
    }));
    assert.match(html,/aria-label="Rechercher un tableau à lier"/);
    assert.match(html,/새 노드/);
    assert.equal(touched('invalid'),'');
    assert.equal(touched('2026-12-30T06:00:00Z',new Date('2026-12-30T06:05:00Z')),new Intl.RelativeTimeFormat('fr-FR').format(-5,'minute'));
    assert.throws(()=>parseSchema('{"properties":{"原文":{"type":"invalid"}}}'),/\$\.properties\.原文\.type/);
    const entered=quickNodeInput('/노드 “原文 {0}”','chat');
    assert.deepEqual(entered,{kind:'add',title:'原文 {0}'});
    assert.deepEqual(quickNodeRequest(board.flow,entered as {kind:'add';title:string}),{flow_id:'board',base_rev:7,title:'原文 {0}',agent:'manual',anchor:'root'});
  } finally { setAppLocale(previous); }
});
