import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BOARD_DRAG,draggedBoard,endBoardDrag,startBoardDrag} from './boardLinkDrag.ts';

test('끄는 동안 어느 보드인지 알려 주고, 놓으면 잊는다',()=>{
  const data=new Map<string,string>(),dataTransfer={effectAllowed:'none' as DataTransfer['effectAllowed'],setData:(type:string,value:string)=>void data.set(type,value),setDragImage(){}};
  assert.equal(draggedBoard(),undefined);
  startBoardDrag({dataTransfer},{id:'a',title:'첫 보드'});
  assert.equal(data.get(BOARD_DRAG),'a');
  // 프로젝트로는 옮기고, 캔버스로는 링크를 만든다.
  assert.equal(dataTransfer.effectAllowed,'copyMove');
  assert.deepEqual(draggedBoard(),{id:'a',title:'첫 보드'});
  endBoardDrag();
  assert.equal(draggedBoard(),undefined);
});
