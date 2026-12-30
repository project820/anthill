/** @jsxRuntime automatic */
/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {appLocales,localeTag,normalizeNode,tr,type BrainTurn,type FlowDoc,type RecapEntry} from '@aflow/core';
import pack from '../../core/src/locales/projects.ts';
import type {Api} from './api.ts';
import {editableMap} from './editableMap.ts';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {ProjectPicker} from './ProjectPicker.tsx';
import type {Project} from './Projects.tsx';
import {distinctLabels,sessionGroups,sessionTree,type SessionRow} from './sessions.ts';
import {projectError,touched} from './shelf.ts';
import {StoryEditor} from './StoryEditor.tsx';
import {boardSource} from './unifiedPlan.ts';

const at='2026-12-14T08:11:23+09:00';
const original='決定 원문 {0}';
const session:SessionRow={id:'session-root',harness:'codex',event:'edit',status:'active',at,count:1,title:original};
const child:SessionRow={...session,id:'session-child',parentId:session.id,role:'cx-review',nickname:'佐藤',title:undefined};
const recap:RecapEntry={id:'recap',rev:2,at,state:'blocked',title:original,reason:'검토 배경',result:'',next:'',source:'notes/記録.md',related:[],sessions:[session.id]};
const project:Project={name:'專案 원문',path:'/tmp/專案',links:[],activity:[session,child],recap:[recap]};
const api={} as Api;
const noop=()=>{};

test('project messages cover every display language and preserve interpolation fields',()=>{
  const fields=(text:string)=>[...new Set(text.match(/\{\d+\}/g)??[])].sort();
  for(const [key,values] of Object.entries(pack)){
    assert.equal(values.length,6,key);
    for(const value of values){
      assert.ok(value.trim().length>0,key);
      assert.doesNotMatch(value,/[가-힣]/,key);
      assert.deepEqual(fields(value),fields(key),key);
    }
  }
});

test('picker and editor translate labels while the user draft, session and option codes stay intact',()=>{
  const initial=getAppLocale();
  try{
    const labels=[
      ['Mac 폴더 연결','막힘'],
      ['Connect a Mac folder','Blocked'],
      ['Mac のフォルダを接続','進行不可'],
      ['连接 Mac 文件夹','受阻'],
      ['連結 Mac 資料夾','受阻'],
      ['Conectar una carpeta del Mac','Bloqueado'],
      ['Connecter un dossier du Mac','Bloqué'],
    ];
    appLocales.forEach((locale,i)=>{
      setAppLocale(locale);
      const picker=renderToStaticMarkup(<ProjectPicker api={api} projects={[project]} connect={async()=>{}} close={noop}/>);
      assert.ok(picker.includes(labels[i][0]),locale);
      const originalTitle=renderToStaticMarkup(<ProjectPicker api={api} projects={[project]} attach={original} connect={async()=>{}} close={noop}/>);
      assert.ok(originalTitle.includes(original),locale);
      const editor=renderToStaticMarkup(<StoryEditor api={api} project={project} initial={recap} close={noop} saved={noop}/>);
      assert.ok(editor.includes('value="'+original+'"'),locale);
      assert.ok(editor.includes('value="'+recap.source+'"'),locale);
      assert.ok(editor.includes('<option value="blocked" selected="">'+labels[i][1]+'</option>'),locale);
      assert.match(editor,/type="checkbox" checked=""/);
      assert.equal(recap.state,'blocked');
      assert.deepEqual(recap.sessions,[session.id]);
    });
  }finally{setAppLocale(initial);}
});

test('session title search keeps the original title and can retain the locale used for a query',()=>{
  const groups=sessionGroups([session,child]);
  const before=distinctLabels([session,child],'en');
  const review=tr('en','검토');
  assert.equal(before(session),original);
  assert.equal(before(child),review+' · 佐藤');
  assert.equal(sessionTree(groups,review,child.id,'en').chosen?.id,child.id);
  assert.equal(sessionTree(groups,review,child.id,'ko').chosen,undefined);
  for(const locale of appLocales){
    assert.equal(sessionTree(groups,'決定',session.id,locale).chosen,session);
    assert.equal(distinctLabels([session,child],locale)(session),original);
  }
});

test('shelf dates use the display locale and local date boundary without rewriting the timestamp',()=>{
  const initial=getAppLocale();
  const lastEdit=new Date(2026,11,4,23,59).toISOString();
  const today=new Date(2026,11,5,0,1);
  try{
    for(const locale of appLocales){
      setAppLocale(locale);
      const expected=new Intl.RelativeTimeFormat(localeTag(locale),{numeric:'auto'}).format(-1,'day');
      assert.equal(touched(lastEdit,today),expected);
      assert.equal(touched('invalid',today),'');
    }
    setAppLocale('en');
    assert.equal(projectError('함께 옮길 보드는 1000개까지 고를 수 있습니다.'),'You can select up to 1,000 boards to move together.');
    assert.equal(projectError('source는 한 줄이어야 합니다.'),'source must fit on one line.');
    assert.equal(projectError('fixture diagnostic /tmp/專案'),'fixture diagnostic /tmp/專案');
  }finally{setAppLocale(initial);}
});

test('editing an outline saves canonical links and roles independently of the display locale',()=>{
  const initial=getAppLocale();
  const root=normalizeNode({id:'root',title:original,x:0,y:0});
  const parts=['첫 항목','次の項目'].map((title,i)=>({title,quote:title,parent:i-1,mark:'none' as const,comment:'',nodeId:'part'+i,edgeId:'line'+i}));
  const doc:FlowDoc={
    flow:{id:'board',title:original,mode:'concept',brainstorm:true,layout:'LR',rev:1,created_at:at,updated_at:at},
    nodes:[root,...parts.map((part,i)=>normalizeNode({id:part.nodeId,title:part.title,parent:root.id,x:40+i*100,y:40}))],
    edges:[],
  };
  const turn:BrainTurn={id:'outline',targetId:root.id,targetTitle:root.title,rev:1,text:parts.map(p=>p.quote).join('\n'),lens:'explore',
    status:'done',reply:'',understanding:'',ideas:[],createdAt:at,outline:{title:original,parts,appliedRev:1}};
  const graph={steps:parts.map((part,i)=>({title:part.title,actor:i?'作者':'사용자 역할',parts:[i]})),links:[{from:0,to:1,basis:0,label:'사용자 연결'}]};
  const before=structuredClone(doc);
  try{
    setAppLocale('ko');
    const ko=editableMap(doc,boardSource([turn]));
    assert.ok(ko.ops.some(op=>op.op==='node.add'&&op.node.role==='원문 항목'));
    for(const locale of appLocales){
      setAppLocale(locale);
      assert.deepEqual(editableMap(doc,boardSource([turn])),ko,locale);
      const withGraph=editableMap(doc,boardSource([{...turn,graph}]));
      assert.ok(withGraph.doc.edges.some(edge=>edge.label==='사용자 연결'&&edge.relation==='자유'),locale);
      assert.ok(withGraph.doc.nodes.some(node=>node.title==='次の項目'&&node.role==='作者'),locale);
    }
    assert.deepEqual(doc,before);
  }finally{setAppLocale(initial);}
});
