/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {shapePath,shapeDetail,shapeInsets,outlineInset} from './shapes.ts';
test('쪽지와 말풍선은 축소해도 닫힌 도형이고 포트를 가운데에 둔다',()=>{
  for(const shape of ['memo','bubble'] as const)for(const [w,h] of [[40,20],[176,64],[200,144]]){
    const path=shapePath(shape,w,h);
    assert.match(path,/^M .*Z$/);
    assert.doesNotMatch(path,/NaN|Infinity/);
    assert.ok(shapeInsets(shape,w,h).x<w/2);
    assert.equal(outlineInset(shape,'right',h/2,w,h),0);
    assert.equal(outlineInset(shape,'bottom',w/2,w,h),0);
    if(shape==='memo')assert.match(shapeDetail(shape,w,h)!,/^M /);
  }
});
