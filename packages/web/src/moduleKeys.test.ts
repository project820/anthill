/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {moduleAction} from './moduleKeys.ts';

const key={key:'g',code:'KeyG',metaKey:true,ctrlKey:false,altKey:false,shiftKey:false,keyCode:71,isComposing:false};
test('한글 입력 중 모듈 명령을 무시하고 Mac과 PC의 물리 키 조합을 구별한다',()=>{
 assert.equal(moduleAction({...key,altKey:true,key:'©'}),'create');
 assert.equal(moduleAction({...key,metaKey:false,ctrlKey:true,altKey:true}),'create');
 assert.equal(moduleAction(key),'group');
 assert.equal(moduleAction({...key,shiftKey:true}),'dissolve');
 for(const patch of [{isComposing:true},{keyCode:229},{metaKey:false},{key:'s',code:'KeyS'},{altKey:true,shiftKey:true}]){
   assert.equal(moduleAction({...key,...patch}),undefined);
 }
});
