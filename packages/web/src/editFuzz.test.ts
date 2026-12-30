import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,lint,normalizeNode,type FlowDoc,type Op} from '@aflow/core';
import {boxes,readPlaces} from './diagram.ts';
import {prepareHistoryEdit} from './editHistory.ts';
import {growNode} from './grow.ts';
import {insertBetween,moveNodes,newGroup,removeNodes,unwrap,wireEdit,wrapNodes} from './groupEdit.ts';
import {settle} from './islands.ts';
import {foldedLines,wirePaths} from './wirePaths.ts';

const sorted=(d:FlowDoc)=>({nodes:[...d.nodes].map(n=>({...n,group:n.group??undefined})).sort((a,b)=>a.id.localeCompare(b.id)),edges:[...d.edges].sort((a,b)=>a.id.localeCompare(b.id))});
const plain=(d:FlowDoc)=>JSON.parse(JSON.stringify(sorted(d)));

test('무작위로 묶고 풀고 접고 옮기고 이어도 되돌리면 그대로다',()=>{
  let seed=11;
  const random=(n:number)=>{seed=seed*16807%2147483647;return seed%n;};
  for(let round=0;round<60;round++){
    let doc:FlowDoc={flow:{id:'f',title:'',layout:random(2)?'LR':'TB',rev:0,mode:'concept',brainstorm:true,arrange:'free',created_at:'',updated_at:''},
      nodes:Array.from({length:4},(_,i)=>normalizeNode({id:'s'+i,kind:'draft',title:'s'+i,x:i*300,y:random(4)*120,order:i})),edges:[]};
    for(let step=0;step<25;step++){
      const pick=()=>doc.nodes[random(doc.nodes.length)],groups=doc.nodes.filter(n=>n.kind==='group'),group=groups[random(groups.length||1)];
      if(!doc.nodes.length)break;
      let ops:Op[]=[];
      const use=(r:{ops:Op[]}|{error:string}|undefined)=>{ops=r&&'ops' in r?r.ops:[];};
      switch(random(11)){
        case 10:{const n=pick(),m=pick(),to=random(2)&&group?group.id:null;if([n,m].every(k=>!to||k.id!==to&&!isWithin(doc,to,k.id))&&!isWithin(doc,n.id,m.id)&&!isWithin(doc,m.id,n.id))ops=moveNodes(doc,new Map([[n.id,{x:random(1500),y:random(900)}],[m.id,{x:random(1500),y:random(900)}]]),to);break;}
        case 0:case 1:use(growNode(doc,pick().id,'child'));break;
        case 2:use(growNode(doc,pick().id,'sibling'));break;
        case 3:use(wrapNodes(doc,[pick().id,pick().id]));break;
        case 4:if(group)use(unwrap(doc,group.id));break;
        case 5:if(group)ops=[{op:'node.update',id:group.id,set:{collapsed:!group.collapsed}}];break;
        case 6:{const n=pick();if(!group||n.id!==group.id)ops=moveNodes(doc,new Map([[n.id,{x:random(1500),y:random(900)}]]),random(2)&&group&&!isWithin(doc,group.id,n.id)?group.id:null);break;}
        case 7:use(wireEdit(doc,{source:pick().id,target:pick().id,sourceHandle:null,targetHandle:null}));break;
        case 8:if(doc.edges.length)ops=insertBetween(doc,doc.edges[random(doc.edges.length)]).ops;else use(newGroup(doc,{x:random(900),y:random(600)}));break;
        case 9:if(!random(3))ops=removeNodes(doc,[pick().id]);break;
      }
      if(!ops.length)continue;
      const complete=settle(doc,ops),{after,entry}=prepareHistoryEdit(doc,complete);
      const at=JSON.stringify([round,step,ops]);
      if(entry){
        const undone=applyOps(after,entry.undo);
        assert.deepEqual(plain(undone),plain(doc),at);
        assert.deepEqual(plain(applyOps(undone,entry.redo)),plain(after),at);
      }
      // 다시 열어도 자리가 그대로다.
      const read=readPlaces(after);
      assert.deepEqual([...boxes(read.doc)],[...boxes(after)],at);
      assert.deepEqual(read.ops,[],at);
      for(const [id,b] of boxes(after))assert.ok(Number.isFinite(b.x+b.y+b.width+b.height),id);
      assert.deepEqual(lint(after).issues.filter(i=>i.code==='unknown_port'||i.code==='missing_node'),[],at);
      const shown=foldedLines(after);
      wirePaths(shown);
      doc=after;
    }
  }
});

function isWithin(doc:FlowDoc,id:string,outer:string){
  let at:string|null|undefined=id;
  for(let d=0;at&&d<64;d++){if(at===outer)return true;at=doc.nodes.find(n=>n.id===at)?.group;}
  return false;
}
