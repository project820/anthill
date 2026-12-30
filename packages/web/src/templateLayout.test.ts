import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,templateDoc,templates} from '@aflow/core';
import {boxes,readPlaces} from './diagram.ts';
import {tidy,turnFlow} from './islands.ts';
import {wirePaths} from './wirePaths.ts';
import {sampleCurve} from './branchCurve.test.ts';

for(const template of templates)test('템플릿은 가로와 세로 모두 카드가 겹치지 않고 선이 남의 카드를 지나지 않는다 · '+template.id,()=>{
  const open=readPlaces(templateDoc(template)).doc;
  const across=applyOps(open,tidy(open)),down=applyOps(across,turnFlow(across,'TB')),back=applyOps(down,turnFlow(down,'LR'));
  for(const doc of [open,across,down,back]){
    const rects=boxes(doc),cards=doc.nodes.filter(n=>n.kind!=='group');
    for(const a of cards)for(const b of cards)if(a.id<b.id){
      const p=rects.get(a.id)!,q=rects.get(b.id)!;
      assert.ok(p.x>=q.x+q.width||q.x>=p.x+p.width||p.y>=q.y+q.height||q.y>=p.y+p.height,doc.flow.layout+' '+a.title+' / '+b.title);
    }
    const lines=wirePaths(doc);
    assert.equal(lines.size,doc.edges.length);
    for(const e of doc.edges)for(const n of cards)if(n.id!==e.source&&n.id!==e.target){
      const r=rects.get(n.id)!,under=sampleCurve(lines.get(e.id)!.d).filter(p=>p.x>r.x+2&&p.x<r.x+r.width-2&&p.y>r.y+2&&p.y<r.y+r.height-2).length;
      assert.ok(under<3,doc.flow.layout+' '+e.id+' × '+n.title+' '+under);
    }
  }
});
