import {test} from 'node:test';
import assert from 'node:assert/strict';
import {COURSE,GLIDE,amid,course,courseAt,follow,spotsOf} from './glide.ts';

const node=(id:string,x:number,y:number,parentId?:string)=>({id,parentId,position:{x,y},data:{item:{kind:'note'}}});
test('묶음 안의 노드는 묶음의 자리까지 더해 어디 있는지 안다',()=>{
  const spots=spotsOf([node('in',10,20,'box'),node('box',100,200,'far'),node('far',1000,0)]);
  assert.deepEqual(spots.get('in'),{x:1110,y:220});
  // 서로를 가리켜도 끝난다.
  assert.ok(spotsOf([node('a',1,1,'b'),node('b',1,1,'a')]).size===2);
});
test('선은 양 끝을 지키며 고르게 나뉘고, 중간 모습도 양 끝 사이에 있다',()=>{
  const flat=course('M 0 0 C 30 0 60 0 90 0')!,bent=course('M 0 40 C 30 40 60 100 90 100 C 120 100 150 160 180 160')!;
  assert.deepEqual([flat[0],flat[1],flat.at(-2),flat.at(-1)],[0,0,90,0]);
  assert.deepEqual([bent[0],bent[1],bent.at(-2),bent.at(-1)],[0,40,180,160]);
  const steps=[];for(let i=2;i<flat.length;i+=2)steps.push(flat[i]-flat[i-2]);
  assert.ok(Math.max(...steps)-Math.min(...steps)<.5);
  const half=amid(flat,bent,.5);
  assert.deepEqual([half[0],half[1],half.at(-2),half.at(-1)],[0,20,135,80]);
  assert.ok(amid(flat,bent,1).every((v,i)=>Math.abs(v-bent[i])<1e-9));
});
test('읽을 수 없는 선은 억지로 움직이지 않는다',()=>{
  for(const d of [undefined,null,'','M 0 0','M 0 0 L 5 5','M 0 0 C 1 1 2 2 3 3 M 9 9 C 1 1 2 2 3 3','M 0 0 C 1 1 2 2'])assert.equal(course(d),undefined,String(d));
});
test('선 끝은 저마다 자기 카드를 따라간다',()=>{
  const line=course('M0 0C100 0 200 0 300 0')!,moved=follow(line,{x:0,y:40},{x:-30,y:0}),last=line.length-2;
  assert.equal(line.length,COURSE*2);
  assert.deepEqual([moved[0],moved[1],moved[last],moved[last+1]],[0,40,270,0]);
});
test('빠르기가 다른 카드에 이어진 선도 처음과 끝이 맞는다',()=>{
  const from=course('M0 0C100 0 200 0 300 0')!,to=course('M50 80C150 80 250 80 350 80')!,ends=[0,undefined] as const;
  const near=(a:Float64Array,b:Float64Array)=>assert.ok(a.every((v,i)=>Math.abs(v-b[i])<1e-6));
  near(courseAt({from,to,ends},0),from);near(courseAt({from,to,ends},5000),to);
  // 먼저 움직이는 끝이 앞서 간다.
  const mid=courseAt({from,to,ends},GLIDE.duration*.3);
  assert.ok(mid[1]>mid[mid.length-1]);
});
test('화살촉 아래의 곧은 끝은 움직이는 동안에도 곧다',()=>{
  // 높이 900을 내려온 뒤 12만큼 곧게 들어간다. 고르게만 나누면 마지막 걸음이 꺾인 곳을 가로지른다.
  const line=course('M0 0C15 0 3 900 18 900C22 900 26 900 30 900')!,n=line.length;
  assert.deepEqual([line[n-4],line[n-3]].map(Math.round),[18,900]);
  const moved=follow(line,{x:0,y:0},{x:0,y:-300});
  assert.ok(Math.abs(moved[n-3]-moved[n-1])<1e-6);
});
