import type {RefObject} from 'react';
import {ui} from './i18n.ts';
import {boardAcceptsInput} from './canvasKeys.ts';
import {createGestureReader,type Point} from './submarineGestures.ts';
import {submarineLock,type LockPhase,type StopReason,type Turn} from './submarineLock.ts';
import {clampToBoard,facing,lean,rollStep,spawnStars,travel,travelTime,type Roll,type Star} from './submarineMotion.ts';
import {flatRoll,hotspot,solidPointer,type Pose,type SolidPointer} from './submarineRender.ts';

export type AgentCue={
  /** Where the sharp point goes, in board coordinates. */
  at:Point;
  state:'moving'|'pointing'|'paused'|'done';
  /** The thing to frame, in board coordinates. */
  box?:{x:number;y:number;width:number;height:number};
  /** A board title comes through as-is. Product labels are source keys. */
  label?:string;
  labelKey?:'일시 정지'|'작업 중'|'임시'|'미리보기'|'AI';
};
export type GuideEvent={
  kind:'move'|'shake'|'circle';
  /** On the screen, and at that moment on the board. The center for a circle. */
  client:Point;flow:Point;
  /** Screen pixels. Only for a circle. */
  rx?:number;ry?:number;
  /** The mean of the two. It says nothing about what a flat ring goes around. */
  radius?:number;
  /** The React Flow node there. */
  nodeId:string|null;
  /** On the clock of performance.now(). */
  start:number;end:number;
};
export type SubmarineOverlayProps={
  /** The .canvas element this is rendered in. */
  board:RefObject<HTMLElement|null>;
  toScreen:(flow:Point)=>Point;
  toFlow:(client:Point)=>Point;
  phase:LockPhase;
  /** A new value for every piece of work. One that was stopped never takes the board again. */
  turn:Turn;
  agent:AgentCue|null;
  /** The board is already free when this is called. */
  onStop:(reason:StopReason,turn:Turn)=>void;
  onGuide?:(event:GuideEvent)=>void;
  onArrive?:(turn:Turn)=>void;
  /** Off when the panel brings its own. */
  stopButton?:boolean;
};

/** The length of the mesh and the square it is drawn in, in CSS pixels. The assistant's pointer comes out about 24 long and the wand 26, like ordinary cursors. */
export const agentSize=23.2,agentBox=46,wandSize=24.7,wandBox=50;
export const agentSpin=.73,wandSpin=.80;
const cyan=[.05,.90,.88] as const,amber=[1,.66,.18] as const;
const ringLife=4000,shakeLife=1200,trailLife=170,room=60;
/** Milliseconds for one roll: on its way somewhere, and while it listens or looks around. */
const quickRoll=900,calmRoll=3200;
/** Left alone for this long, it rolls only now and then. */
const drowsy=24_000,nap=9000;

export type Scene={cue(agent:AgentCue|null,turn:Turn):void;halt(turn:Turn):void;dispose():void};
type Live=RefObject<SubmarineOverlayProps>;

/** Everything that moves. It runs outside React and only while there is something to see. */
export function createScene(root:HTMLElement,live:Live):Scene{
  const part=<T extends Element>(selector:string)=>root.querySelector<T>(selector)!;
  const sky=part<HTMLCanvasElement>('.sm-sky'),ink=sky.getContext('2d');
  const target=part<HTMLElement>('.sm-target'),ring=part<HTMLElement>('.sm-ring'),shaken=part<HTMLElement>('.sm-shake');
  const arrow=part<HTMLElement>('.sm-agent'),name=part<HTMLElement>('.sm-agent>b'),wand=part<HTMLElement>('.sm-wand'),plain=part<SVGElement>('.sm-agent>.sm-flat');
  const calm=matchMedia('(prefers-reduced-motion: reduce)'),listening=new AbortController(),opts={signal:listening.signal};
  const reader=createGestureReader();
  let frame=0,last=0,gone=false;

  // The assistant's pointer. Its place is kept in board coordinates, so it stays on its target when the view moves.
  let cue:AgentCue|null=null,turn:Turn='',halted:Turn|null=null;
  let at:Point|null=null,trip:{from:Point;to:Point;start:number;ms:number}|null=null,arrived='';
  let pose={tiltX:0,tiltY:0},lift=.35,shown=0,finished=0,before:Point|null=null,drawn='',painted=0,roll:Roll=facing,told=0;
  // The person's wand.
  let hand:Point|null=null,trail:(Point&{t:number})[]=[],stars:Star[]=[],sown:Point|null=null,wandPose={tiltX:0,tiltY:0},dirty=false,wandDrawn=false;
  let signs:{el:HTMLElement;at:Point;rx:number;ry:number;born:number;life:number}[]=[],view='';

  function solid(holder:HTMLElement,kind:'pointer'|'wand',box:number){
    const canvas=holder.querySelector('canvas')!;
    let made:SolidPointer|null=null;
    const make=()=>{made=solidPointer(canvas,kind);holder.toggleAttribute('data-flat',!made);drawn='';wandDrawn=false;wake();};
    for(const el of [canvas,holder.querySelector<SVGElement>('.sm-flat')!])
      Object.assign(el.style,{width:box+'px',height:box+'px',left:-box*hotspot.x+'px',top:-box*hotspot.y+'px',transformOrigin:box*hotspot.x+'px '+box*hotspot.y+'px'});
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();made?.dispose();made=null;holder.toggleAttribute('data-flat',true);},opts);
    canvas.addEventListener('webglcontextrestored',make,opts);
    make();
    return {get now(){return made;},dispose(){made?.dispose();made=null;}};
  }
  const body=solid(arrow,'pointer',agentBox),stick=solid(wand,'wand',wandBox);

  function wake(){if(!frame&&!gone){last=performance.now();frame=requestAnimationFrame(tick);}}
  function tick(now:number){
    frame=0;
    const dt=Math.min(50,Math.max(1,now-last)),frameBox=root.getBoundingClientRect(),ratio=Math.min(2,devicePixelRatio||1);
    last=now;
    const local=(flow:Point):Point=>{const p=live.current.toScreen(flow);return {x:p.x-frameBox.left,y:p.y-frameBox.top};};
    const moving=[drawAgent(now,dt,ratio,frameBox,local),drawSigns(now,local),drawWand(dt,ratio),drawSky(now,dt,ratio,frameBox)];
    if(moving.some(Boolean)&&!gone&&!frame)frame=requestAnimationFrame(tick);
  }

  function drawAgent(now:number,dt:number,ratio:number,frameBox:DOMRect,local:(p:Point)=>Point){
    if(!cue||!at){arrow.style.opacity='0';target.style.opacity='0';return false;}
    if(trip){
      const u=trip.ms?(now-trip.start)/trip.ms:1;
      at=travel(trip.from,trip.to,u);
      if(u>=1){trip=null;arrive();if(!cue)return true;}
    }
    if(!trip&&cue.state==='done'&&!finished){finished=now;arrow.dataset.click='';}
    const spot=clampToBoard(local(at),frameBox,28);
    const speed=trip&&before&&!calm.matches?lean((spot.x-before.x)/dt,(spot.y-before.y)/dt):lean(0,0),ease=1-Math.exp(-dt/70);
    before=spot;
    pose={tiltX:pose.tiltX+(speed.tiltX-pose.tiltX)*ease,tiltY:pose.tiltY+(speed.tiltY-pose.tiltY)*ease};
    const still=calm.matches||cue.state==='paused';
    lift+=((trip?.95:still?.3:.38+.14*Math.sin(now/520))-lift)*ease;
    const since=finished?now-finished:-1,press=since>=0&&since<280&&!calm.matches?Math.sin(Math.PI*since/280):0;
    const leaving=since>1100;
    shown+=((leaving?0:1)-shown)*(1-Math.exp(-dt/(leaving?90:45)));
    if(leaving&&shown<.02){cue=null;at=null;return true;}
    // It rolls on its way and while it has nothing to point at. Once there is a target it turns its face to the viewer and holds still.
    const seeking=cue.state==='moving'&&!cue.box,idle=now-told,awake=idle<drowsy||(idle-drowsy)%nap>nap-calmRoll;
    roll=calm.matches?facing:rollStep(roll,dt,trip?2*Math.PI/quickRoll:seeking&&awake?2*Math.PI/calmRoll:0);
    // The person's wand stays readable where the two meet.
    const near=hand&&Math.hypot(hand.x-spot.x,hand.y-spot.y)<20;
    arrow.style.transform='translate3d('+spot.x.toFixed(2)+'px,'+spot.y.toFixed(2)+'px,0)';
    arrow.style.opacity=String(+(shown*(near?.5:1)).toFixed(3));
    arrow.dataset.state=trip?'moving':cue.state;
    arrow.toggleAttribute('data-outside',spot.outside);
    arrow.toggleAttribute('data-left',spot.x>frameBox.width-190);
    arrow.toggleAttribute('data-above',spot.y>frameBox.height-52);
    const label=cue.labelKey ? ui(cue.labelKey) : cue.label ?? '';
    const said=spot.outside ? label ? ui('{0} · 화면 밖', label) : ui('화면 밖') : label;
    if(name.textContent!==said)name.textContent=said;
    // So small a body needs more points than the screen has, or its band and lens would crumble.
    const fine=Math.min(4,Math.max(3,2*ratio));
    const full:Pose={...pose,press,spin:agentSpin,roll:roll.angle},sparkle=Math.min(1,roll.speed*calmRoll/(2*Math.PI)),time=calm.matches?0:now/1000%600;
    const key=[pose.tiltX.toFixed(3),pose.tiltY.toFixed(3),press.toFixed(2),roll.angle.toFixed(3),lift.toFixed(3),time.toFixed(2),cue.state,fine].join();
    // At rest only the lens and the shadow breathe, and a few pictures a second are enough for that.
    if(key!==drawn&&(trip||press||roll!==facing||!drawn||now-painted>80)){
      if(body.now)body.now.draw(full,{time,band:cue.state==='paused'?amber:cyan,lift,sparkle},agentSize,agentBox,fine);
      else{
        const {angle,across}=flatRoll(full,agentSize,agentBox);
        plain.style.transform='rotate('+angle.toFixed(4)+'rad) scale(1,'+across.toFixed(3)+') rotate('+(-angle).toFixed(4)+'rad)';
      }
      drawn=key;painted=now;
    }
    frameTarget(local,leaving);
    return true;
  }
  function frameTarget(local:(p:Point)=>Point,leaving:boolean){
    const box=cue?.box;
    if(!box||leaving){target.style.opacity='0';return;}
    const a=local(box),b=local({x:box.x+box.width,y:box.y+box.height});
    Object.assign(target.style,{opacity:'1',transform:'translate3d('+(a.x-7).toFixed(1)+'px,'+(a.y-7).toFixed(1)+'px,0)',
      width:(b.x-a.x+14).toFixed(1)+'px',height:(b.y-a.y+14).toFixed(1)+'px'});
    target.toggleAttribute('data-paused',cue!.state==='paused');
  }
  function arrive(){
    const key=turn+'|'+at!.x+'|'+at!.y;
    if(arrived===key||halted===turn)return;
    arrived=key;live.current.onArrive?.(turn);
  }

  function drawSigns(now:number,local:(p:Point)=>Point){
    signs=signs.filter(sign=>{
      const age=now-sign.born;
      if(age>sign.life){sign.el.style.opacity='0';return false;}
      const p=local(sign.at),edge=local({x:sign.at.x+sign.rx,y:sign.at.y+sign.ry}),rx=Math.max(12,edge.x-p.x),ry=Math.max(12,edge.y-p.y);
      Object.assign(sign.el.style,{transform:'translate3d('+(p.x-rx).toFixed(1)+'px,'+(p.y-ry).toFixed(1)+'px,0)',width:2*rx+'px',height:2*ry+'px',
        opacity:String(+Math.min(1,(sign.life-age)/500).toFixed(2))});
      return true;
    });
    return signs.length>0;
  }

  function drawWand(dt:number,ratio:number){
    if(!hand)return false;
    const recent=trail.length>1&&performance.now()-trail.at(-1)!.t<40,a=trail.at(-2),b=trail.at(-1);
    const speed=recent&&!calm.matches?lean((b!.x-a!.x)/Math.max(4,b!.t-a!.t),(b!.y-a!.y)/Math.max(4,b!.t-a!.t)):lean(0,0),ease=1-Math.exp(-dt/60);
    wandPose={tiltX:wandPose.tiltX+(speed.tiltX-wandPose.tiltX)*ease,tiltY:wandPose.tiltY+(speed.tiltY-wandPose.tiltY)*ease};
    // The star is what one aims with, so the wand only leans a little.
    const settling=recent||Math.abs(wandPose.tiltX)+Math.abs(wandPose.tiltY)>.004;
    if(settling||!wandDrawn){
      stick.now?.draw({tiltX:wandPose.tiltX*.4,tiltY:wandPose.tiltY*.4,press:0,spin:wandSpin},{time:calm.matches?0:performance.now()/1000%600,band:cyan,lift:.3},wandSize,wandBox,Math.min(4,Math.max(3,2*ratio)));
      wandDrawn=true;
    }
    return settling;
  }

  function drawSky(now:number,dt:number,ratio:number,frameBox:DOMRect){
    if(!ink)return false;
    trail=trail.filter(p=>now-p.t<trailLife);
    stars=stars.filter(s=>now-s.born<s.life);
    if(hand&&!calm.matches){if(sown)stars.push(...spawnStars(sown,hand,stars.length,room,Math.random,now));sown=hand;}
    const busy=!calm.matches&&(trail.length>1||stars.length>0);
    if(!busy&&!dirty)return false;
    const w=Math.round(frameBox.width*ratio),h=Math.round(frameBox.height*ratio);
    if(sky.width!==w||sky.height!==h){sky.width=w;sky.height=h;}
    ink.setTransform(ratio,0,0,ratio,0,0);ink.clearRect(0,0,frameBox.width,frameBox.height);
    dirty=busy;
    if(!busy)return false;
    ink.lineCap='round';
    for(let i=1;i<trail.length;i++){
      const p=trail[i],k=1-(now-p.t)/trailLife;
      ink.strokeStyle='hsl('+((p.x+p.y)*.9+now*.12)%360+' 95% 62% / '+(.62*k).toFixed(3)+')';ink.lineWidth=.5+1.9*k;
      ink.beginPath();ink.moveTo(trail[i-1].x,trail[i-1].y);ink.lineTo(p.x,p.y);ink.stroke();
    }
    for(const s of stars){
      const u=(now-s.born)/s.life,size=s.size*(1-u*.6);
      s.x+=s.vx*dt;s.y+=s.vy*dt;
      ink.save();ink.translate(s.x,s.y);ink.rotate(s.spin+u*1.6);
      ink.fillStyle='hsl('+s.hue.toFixed(0)+' 96% 66% / '+(1-u*u).toFixed(3)+')';
      ink.beginPath();
      for(let i=0;i<10;i++){const a=i*Math.PI/5,d=i%2?size*.45:size;ink.lineTo(Math.cos(a)*d,Math.sin(a)*d);}
      ink.closePath();ink.fill();ink.restore();
    }
    return true;
  }

  /** Says that the wand points at nothing now. Silence would read as resting on the last node it crossed. */
  function letGo(client:Point,time:number){
    const {toFlow,onGuide}=live.current;
    onGuide?.({kind:'move',client,flow:toFlow(client),nodeId:null,start:time,end:time});
  }
  function hide(e:Event){
    if(!hand)return;
    const frameBox=root.getBoundingClientRect();
    letGo({x:hand.x+frameBox.left,y:hand.y+frameBox.top},e.timeStamp);
    hand=null;sown=null;reader.reset();wand.style.opacity='0';
    live.current.board.current?.removeAttribute('data-submarine-wand');
    wake();
  }
  const nodeOf=(el:Element|null|undefined)=>el?.closest<HTMLElement>('.react-flow__node')?.dataset.id??null;
  function under(p:Point){
    const board=live.current.board.current;
    for(const el of document.elementsFromPoint(p.x,p.y))if(board?.contains(el)){const id=nodeOf(el);if(id)return id;}
    return null;
  }
  function point(e:PointerEvent){
    const board=live.current.board.current,el=e.target instanceof Element?e.target:null;
    if(!board||!boardAcceptsInput(board)||!el||e.pointerType==='touch'||!board.contains(el)||el.closest('[data-submarine-control]')){hide(e);return;}
    const frameBox=root.getBoundingClientRect(),client={x:e.clientX,y:e.clientY};
    hand={x:client.x-frameBox.left,y:client.y-frameBox.top};
    // Moved here and now, without waiting for the next frame.
    wand.style.transform='translate3d('+hand.x+'px,'+hand.y+'px,0)';wand.style.opacity='1';
    board.setAttribute('data-submarine-wand','');
    trail.push({...hand,t:performance.now()});
    wake();
    const {toScreen,toFlow,onGuide}=live.current;
    // A sign is drawn over a board that holds still, and never with a button down while the board can be dragged.
    const a=toScreen({x:0,y:0}),b=toScreen({x:1000,y:0}),seen=[a.x,a.y,b.x].map(Math.round).join();
    if(seen!==view){view=seen;reader.reset();}
    if(e.buttons&&submarineLock.phase==='idle'){reader.reset();letGo(client,e.timeStamp);return;}
    onGuide?.({kind:'move',client,flow:toFlow(client),nodeId:nodeOf(el),start:e.timeStamp,end:e.timeStamp});
    const sign=reader.push({...client,t:e.timeStamp});
    if(!sign)return;
    const flow=toFlow(sign.at),circle=sign.kind==='circle';
    const mark=circle?ring:shaken,scale=(b.x-a.x)/1000||1;
    signs=[...signs.filter(s=>s.el!==mark),{el:mark,at:flow,rx:(circle?sign.rx:26)/scale,ry:(circle?sign.ry:26)/scale,born:performance.now(),life:circle?ringLife:shakeLife}];
    onGuide?.({kind:sign.kind,client:sign.at,flow,...circle&&{rx:sign.rx,ry:sign.ry,radius:sign.radius},nodeId:under(sign.at),start:sign.start,end:sign.end});
  }
  window.addEventListener('pointermove',point,{capture:true,passive:true,signal:listening.signal});
  window.addEventListener('blur',hide,opts);
  window.addEventListener('anthill-language',wake,opts);
  document.documentElement.addEventListener('pointerleave',hide,opts);
  calm.addEventListener('change',()=>{drawn='';wandDrawn=false;wake();},opts);

  return {
    cue(next,now){
      if(!next||halted===now){cue=null;at=null;trip=null;shown=0;finished=0;delete arrow.dataset.click;wake();return;}
      const fresh=turn!==now;
      if(fresh)arrived='';
      if(fresh||next.state!=='done'){finished=0;delete arrow.dataset.click;}
      cue=next;turn=now;told=performance.now();
      if(!at){
        // It comes in from beside its target, so the eye can follow the last stretch.
        const {toScreen,toFlow}=live.current,p=toScreen(next.at);
        at=toFlow({x:p.x+130,y:p.y+95});before=null;shown=0;roll=facing;
        if(next.state==='paused')at=next.at;
      }
      if(next.state==='paused')trip=null;
      else if(!trip||trip.to.x!==next.at.x||trip.to.y!==next.at.y){
        const a=live.current.toScreen(at),b=live.current.toScreen(next.at),distance=Math.hypot(b.x-a.x,b.y-a.y);
        if(at.x!==next.at.x||at.y!==next.at.y||arrived!==now+'|'+at.x+'|'+at.y)
          trip={from:at,to:next.at,start:performance.now(),ms:calm.matches?0:travelTime(distance)};
      }
      wake();
    },
    /** The moment of stopping: nothing may move on, not even for the frame it takes to hear back. */
    halt(stopped){halted=stopped;cue=null;at=null;trip=null;shown=0;arrow.style.opacity='0';target.style.opacity='0';wake();},
    dispose(){
      gone=true;cancelAnimationFrame(frame);frame=0;listening.abort();
      live.current.board.current?.removeAttribute('data-submarine-wand');
      body.dispose();stick.dispose();
    },
  };
}
