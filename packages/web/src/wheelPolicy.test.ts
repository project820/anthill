/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PanOnScrollMode,XYPanZoom} from '@xyflow/system';
import {canvasDrag,canvasWheel} from './wheelPolicy.ts';

// Drive React Flow's installed event handler with a minimal, offset canvas.
class Pane extends EventTarget {
  clientLeft=0;
  clientTop=0;
  constructor(readonly width:number,readonly cluster:boolean){super();}
  getBoundingClientRect(){return {left:80,top:50,width:this.width,height:480};}
  closest(selector:string){return this.cluster&&['.nowheel','.nopan'].includes(selector)?this:null;}
}
class Mouse extends Event {}
function navigate(width:number,deltaY:number|'drag',cluster=false,ctrlKey=false,button=0,selects=true){
  const pane=new Pane(width,cluster);
  const zoom=XYPanZoom({domNode:pane as unknown as Element,minZoom:.04,maxZoom:2.5,
    viewport:{x:0,y:0,zoom:1},translateExtent:[[-Infinity,-Infinity],[Infinity,Infinity]],onDraggingChange(){}});
  zoom.update({...canvasWheel,panOnDrag:canvasDrag(selects).panOnDrag,lib:'react',noWheelClassName:'nowheel',noPanClassName:'nopan',
    panOnScrollMode:PanOnScrollMode.Free,panOnScrollSpeed:.5,zoomOnPinch:true,
    preventScrolling:true,userSelectionActive:false,zoomActivationKeyPressed:false,
    connectionInProgress:false,paneDragThreshold:1,onTransformChange(){}});
  if(deltaY==='drag'){
    const view=Object.assign(new EventTarget(),{document:{documentElement:{onselectstart:null}}});
    const mouse=(type:string,clientX:number,clientY:number)=>
      Object.assign(new Mouse(type,{cancelable:true}),{view,clientX,clientY,button});
    pane.dispatchEvent(mouse('mousedown',153,171));
    view.dispatchEvent(mouse('mousemove',176,184));
    view.dispatchEvent(mouse('mouseup',176,184));
    const result=zoom.getViewport();
    zoom.destroy();
    return {...result,handled:result.x!==0||result.y!==0};
  }
  const event=Object.assign(new Mouse('wheel',{cancelable:true}),{
    deltaMode:0,deltaX:0,deltaY,ctrlKey,clientX:153,clientY:171,button:0});
  pane.dispatchEvent(event);
  const view=zoom.getViewport();
  zoom.destroy();
  return {...view,handled:event.defaultPrevented};
}

test('통합 캔버스 휠은 포인터를 고정하고 내부 스크롤을 보존한다',async t=>{
  const globals=Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,{Element:Pane,MouseEvent:Mouse});
  t.after(()=>{
    for(const key of ['Element','MouseEvent'] as const){
      if(globals[key])Object.defineProperty(globalThis,key,globals[key]);
      else Reflect.deleteProperty(globalThis,key);
    }
  });
  for(const width of [1200,320])await t.test(width+'px',()=>{
    for(const delta of [-100,100]){
      const view=navigate(width,delta);
      assert.ok(delta<0?view.zoom>1:view.zoom<1,JSON.stringify(view));
      assert.ok(Math.abs(view.x+73*view.zoom-73)<1e-8);
      assert.ok(Math.abs(view.y+121*view.zoom-121)<1e-8);
    }
    assert.deepEqual(navigate(width,100,true),{x:0,y:0,zoom:1,handled:false});
    assert.ok(navigate(width,-100,false,true).zoom>1);
    // 왼쪽 끌기는 선택 상자이고, 휠 버튼을 누른 끌기만 화면을 옮긴다.
    assert.deepEqual(navigate(width,'drag'),{x:0,y:0,zoom:1,handled:false});
    assert.deepEqual(navigate(width,'drag',false,false,1),{x:23,y:13,zoom:1,handled:true});
    assert.deepEqual(navigate(width,'drag',false,false,0,false),{x:23,y:13,zoom:1,handled:true});
  });
});
