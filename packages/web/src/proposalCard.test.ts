/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Position,ReactFlowProvider} from '@xyflow/react';
import {curve} from './flowGeometry.ts';
import type {BrainCandidate} from '@aflow/core';
import type {OfferGroup} from './BrainBranches.tsx';
import {ProposalCard} from './ProposalCard.tsx';

// Canvas styles are loaded by Vite in the app.
const hooks=registerHooks({load(url,context,next){
  return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);
}});
const {BrainBranches}=await import('./BrainBranches.tsx').finally(()=>hooks.deregister());
const idea:BrainCandidate={id:'idea-1',kind:'risk',title:'변경 <전> & 후',why:'추가 확인이 필요합니다.',status:'open'};
function group(calls:string[]=[]):OfferGroup{
  return {turnId:'turn',anchorId:'node',ideas:[idea],pending:false,busy:false,highlight:idea.id,
    onInspect:id=>calls.push('inspect '+id),onHold:id=>calls.push('hold '+id),onAdopt:id=>calls.push('adopt '+id)};
}

test('후보의 출처와 원문을 구분하고 저장 중에도 이유를 확인할 수 있다',()=>{
  const row={...group(),busy:true};
  const html=renderToStaticMarkup(createElement(ProposalCard,{idea,row}));
  assert.ok(html.includes('brain-card nodrag nopan'));
  assert.ok(html.includes('brain-inspect'));
  assert.ok(html.includes('brain-adopt'));
  assert.ok(html.includes('AI 걸림돌')&&html.includes('확인'));
  assert.ok(html.includes('aria-description="'+idea.why+'"'));
  assert.ok(html.includes('aria-label="변경 &lt;전&gt; &amp; 후 보류"'));
  assert.ok(html.includes('aria-label="변경 &lt;전&gt; &amp; 후 가지로 추가"'));
  assert.ok(html.includes('data-highlight="true"'));
  const buttons=html.match(/<button[^>]*>/g)??[];
  assert.equal(buttons.length,3);
  assert.ok(buttons.every(b=>b.includes('type="button"')&&!b.includes('tabindex')));
  assert.deepEqual(buttons.map(b=>b.includes('disabled')), [false,true,true]);
});
test('확인·보류·채택은 해당 후보에 한 번씩 전달된다',()=>{
  const calls:string[]=[];
  const card=ProposalCard({idea,row:group(calls)});
  for(const button of card.props.children)button.props.onClick();
  assert.deepEqual(calls,['inspect idea-1','hold idea-1','adopt idea-1']);
  let stopped=0;
  for(const name of ['onClick','onDoubleClick'])card.props[name]({stopPropagation:()=>stopped++});
  assert.equal(stopped,2);
});

for(const layout of ['LR','TB'] as const){
  test(layout+' 후보와 대기 카드의 선은 노드에서 10px 떨어져 카드 변 중앙까지 이어진다',()=>{
    const anchor={x:20,y:40,width:100,height:60};
    const row=group();
    for(const pending of [false,true]){
      const height=pending?44:78;
      const content=createElement(BrainBranches,{
        layout,dark:false,reduced:true,seen:new Set<string>(),finalBoxes:new Map([[row.anchorId,anchor]]),
        nodes:[{id:row.anchorId,position:anchor,width:anchor.width,height:anchor.height}],
        board:{groups:[{...row,pending,ideas:pending?[]:[idea]}],positions:new Map(),destinations:new Map()},
      });
      const html=renderToStaticMarkup(createElement(ReactFlowProvider,{children:content}));
      const [left,top]=html.match(/left:(-?[\d.]+)px;top:(-?[\d.]+)px/)!.slice(1).map(Number);
      assert.ok(html.includes('width:224px'));
      assert.deepEqual([left,top],layout==='LR'?[196,70-height/2]:[-42,168]);
      const path=html.match(/<path [^>]*d="([^"]+)"/)![1];
      const coords=path.match(/-?[\d.]+/g)!.map(Number);
      assert.deepEqual(coords.slice(0,2),layout==='LR'?[130,70]:[70,110]);
      assert.deepEqual(coords.slice(-2),layout==='LR'?[left,top+height/2]:[left+112,top]);
      assert.ok(html.includes(pending?'role="status"':'data-idea="idea-1"'));
    }
  });
}

test('멀리 벌어진 두 후보도 공통 곡선으로 연결하고 보류·채택한 후보는 제외한다',()=>{
  const row=group();
  row.ideas=[idea,{...idea,id:'held',status:'held'},{...idea,id:'adopted',status:'adopted'},
    {...idea,id:'next',kind:'test',title:'별도 검증'}];
  const anchor={x:20,y:40,width:100,height:60};
  for(const layout of ['LR','TB'] as const){
    const html=renderToStaticMarkup(createElement(ReactFlowProvider,{children:createElement(BrainBranches,{
      layout,dark:true,reduced:true,seen:new Set<string>(),finalBoxes:new Map([[row.anchorId,anchor]]),
      nodes:[{id:row.anchorId,position:anchor,width:anchor.width,height:anchor.height}],
      board:{groups:[row],positions:new Map(),destinations:new Map()},
    })}));
    assert.deepEqual([...html.matchAll(/data-idea="([^"]+)"/g)].map(m=>m[1]),['idea-1','next']);
    const paths=[...html.matchAll(/<path class="(?:is-lit)?" d="([^"]+)"/g)].map(m=>m[1]);
    const expected=[-1,1].map(sign=>layout==='LR'
      ?curve(130,70,Position.Right,196,70+sign*46,Position.Left,0,false,32).d
      :curve(70,110,Position.Bottom,70+sign*119,168,Position.Top,0,false,32).d);
    assert.deepEqual(paths,expected);
  }
});
