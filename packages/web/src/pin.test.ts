import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,normalizeEdge,normalizeNode,type FlowDoc,type FlowNode} from '@aflow/core';
import {boxes,measure} from './diagram.ts';
import {lineUp} from './arrange.ts';
import {moveNodes} from './groupEdit.ts';
import {growNode} from './grow.ts';
import {settle,tidy,turnFlow} from './islands.ts';

const board=(layout:'LR'|'TB',nodes:(Partial<FlowNode>&{id:string})[],wires:string[]=[]):FlowDoc=>({
  flow:{id:'f',title:'',layout,rev:0,created_at:'',updated_at:'',mode:'concept',brainstorm:true,arrange:'free'},
  nodes:nodes.map((n,order)=>normalizeNode({title:n.id,order,...n})),
  edges:wires.map(w=>{const [source,target]=w.split('>');return normalizeEdge({id:w,source,target});})});
const at=(doc:FlowDoc,id:string)=>{const b=boxes(doc).get(id)!;return [b.x,b.y];};
const clear=(doc:FlowDoc)=>{
  const rects=boxes(doc),flat=doc.nodes.filter(n=>n.kind!=='group');
  for(const a of flat)for(const b of flat)if(a.id<b.id){
    const p=rects.get(a.id)!,q=rects.get(b.id)!;
    assert.ok(p.x>=q.x+q.width||q.x>=p.x+p.width||p.y>=q.y+q.height||q.y>=p.y+p.height,a.id+' '+b.id);
  }
};

for(const layout of ['LR','TB'] as const){
  test(layout+' 고정한 노드는 정리해도 그대로 있고 나머지가 맞춰 선다',()=>{
    const doc=board(layout,[{id:'a',x:0,y:0},{id:'b',parent:'a',x:700,y:420,pinned:true,fixed:true},{id:'c',parent:'b',x:900,y:0},{id:'d',parent:'a',x:10,y:300}],['a>b','b>c','a>d']);
    const next=applyOps(doc,tidy(doc));
    assert.deepEqual(at(next,'b'),[700,420]);
    clear(next);
    assert.ok(layout==='LR'?at(next,'c')[0]>876:at(next,'c')[1]>484);
    assert.deepEqual(tidy(next),[]);
  });
  test(layout+' 합류가 있는 그림도 고정한 노드에 맞춰 정리한다',()=>{
    const doc=board(layout,[{id:'a'},{id:'b',y:200},{id:'c',x:500,y:500,pinned:true,fixed:true},{id:'d',x:20,y:20}],['a>c','b>c','c>d']);
    const next=applyOps(doc,tidy(doc));
    assert.deepEqual(at(next,'c'),[500,500]);
    clear(next);
  });
  test(layout+' 옆에서 자란 가지는 고정한 노드를 밀지 않는다',()=>{
    const near=layout==='LR'?{x:248,y:0}:{x:0,y:128};
    let doc=board(layout,[{id:'a'},{id:'still',...near,pinned:true,fixed:true}]);
    for(let i=0;i<3;i++){const made=growNode(doc,'a','child')!;doc=applyOps(doc,settle(doc,made.ops));}
    assert.deepEqual(at(doc,'still'),[near.x,near.y]);
    clear(doc);
  });
}
test('그룹을 옮기면 안에 고정한 노드도 함께 가고, 나란히 놓기는 고정한 노드를 지나친다',()=>{
  const doc=board('LR',[{id:'g',kind:'group'},{id:'a',group:'g',x:24,y:56,pinned:true,fixed:true},{id:'b',x:600,y:90}]);
  const moved=applyOps(doc,settle(doc,moveNodes(doc,new Map([['g',{x:300,y:200}]]),null)));
  assert.deepEqual(at(moved,'a'),[324,256]);
  const flat=board('LR',[{id:'a',x:0,y:0,fixed:true},{id:'b',x:300,y:80}]);
  assert.deepEqual(lineUp(flat,['a','b'],'x').map(o=>o.op==='node.update'&&o.id),['b']);
  assert.ok(measure(flat));
});
test('방향을 바꾸면 그룹 안에 나란히 있던 노드도 함께 돌아 같은 줄에 선다',()=>{
  const doc=board('LR',[{id:'g',kind:'group',x:300},{id:'a',group:'g',x:24,y:56},{id:'b',group:'g',x:24,y:168},{id:'s'}],['s>a','s>b']);
  const down=applyOps(doc,turnFlow(doc,'TB'));
  assert.equal(at(down,'a')[1],at(down,'b')[1]);
  clear(down);
  const back=applyOps(down,turnFlow(down,'LR'));
  assert.equal(at(back,'a')[0],at(back,'b')[0]);
  clear(back);
});
test('정리하면 그룹 안에서 조금 어긋난 노드가 같은 줄에 선다',()=>{
  const doc=board('LR',[{id:'g',kind:'group'},{id:'a',group:'g',x:24,y:56},{id:'b',group:'g',x:136,y:200},{id:'far',group:'g',x:400,y:60}]);
  const next=applyOps(doc,tidy(doc));
  assert.equal(at(next,'a')[0],at(next,'b')[0]);
  assert.ok(at(next,'far')[0]-at(next,'a')[0]>200);
  assert.deepEqual(tidy(next),[]);
});
for(const layout of ['LR','TB'] as const)test(layout+' 열린 그룹에 입력을 추가하면 이름이 들어갈 자리가 생기고 안의 노드는 제자리에 있다',()=>{
  const doc=board(layout,[{id:'g',kind:'group',x:200,y:200},{id:'a',group:'g',x:24,y:56}]),before=boxes(doc);
  const next=applyOps(doc,settle(doc,[{op:'node.update',id:'g',set:{inputs:[{id:'in',label:'예산'}]}}])),after=boxes(next);
  assert.deepEqual(at(next,'a'),at(doc,'a'));
  const side=layout==='LR'?'x':'y';
  assert.ok(after.get('g')![side]<before.get('g')![side]);
});
