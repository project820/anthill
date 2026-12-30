import assert from 'node:assert/strict';
import test from 'node:test';
import {places,size} from './intro/places.ts';

test('소개 화면의 노드는 넣기 전에도 뒤에도 겹치지 않고 판 안에 있다',()=>{
  for(const narrow of [false,true])for(const inserted of [false,true]){
    const {at,width,height,lines}=places(narrow,inserted),shown=Object.entries(at).filter(([id])=>inserted||id!=='new');
    for(const [id,p] of shown){
      assert.ok(p.x>=0&&p.y>=0&&p.x+size.width<=width&&p.y+size.height<=height,id);
      for(const [other,q] of shown)if(other!==id)assert.ok(Math.abs(p.x-q.x)>=size.width||Math.abs(p.y-q.y)>=size.height,id+' '+other);
    }
    for(const line of lines)for(const id of line)assert.ok(shown.some(([one])=>one===id),id);
    assert.equal(lines.some(([a,b])=>a==='stock'&&b==='plan'),!inserted);
  }
});
