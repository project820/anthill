import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ui} from './i18n.ts';
import {submarineLock,type LockPhase,type Turn} from './submarineLock.ts';
import {flatLens,flatOutline,project,type Pose} from './submarineRender.ts';
import {agentBox,agentSize,agentSpin,createScene,wandBox,wandSize,wandSpin,type Scene,type SubmarineOverlayProps} from './submarineScene.ts';
import './submarineOverlay.css';

export type {AgentCue,GuideEvent,SubmarineOverlayProps} from './submarineScene.ts';

const rest=(spin:number):Pose=>({tiltX:0,tiltY:0,press:0,spin});
const lens=flatLens(rest(agentSpin),agentSize,agentBox);
const waiting:Record<Exclude<LockPhase,'idle'>,string>={working:'AI가 작업하고 있습니다',confirm:'확정을 기다립니다',ask:'답을 기다립니다'};

export function SubmarineOverlay(props:SubmarineOverlayProps){
  const {phase,turn,agent,stopButton=true}=props;
  const root=useRef<HTMLDivElement>(null),live=useRef(props),stage=useRef<Scene>(null);
  const [halted,setHalted]=useState<Turn|null>(null);
  useLayoutEffect(()=>{live.current=props;});
  useLayoutEffect(()=>{
    const made=createScene(root.current!,live);
    stage.current=made;
    return ()=>{made.dispose();stage.current=null;};
  },[]);
  useLayoutEffect(()=>{submarineLock.set(phase,turn);},[phase,turn]);
  useEffect(()=>{
    const off=submarineLock.onStop((reason,stopped)=>{
      stage.current?.halt(stopped);setHalted(stopped);
      live.current.onStop(reason,stopped);
    });
    // Leaving the mode always gives the board back.
    return ()=>{off();submarineLock.set('idle','');};
  },[]);
  const {x,y}=agent?.at??{},{x:bx,y:by,width,height}=agent?.box??{};
  useLayoutEffect(()=>{stage.current?.cue(live.current.agent,turn);},[turn,agent===null,agent?.state,agent?.label,agent?.labelKey,x,y,bx,by,width,height]);
  const busy=phase!=='idle'&&halted!==turn;
  return <div ref={root} className="submarine-overlay">
    <canvas className="sm-sky" aria-hidden="true"/>
    <div className="sm-target" aria-hidden="true"/>
    <div className="sm-ring" aria-hidden="true"/>
    <div className="sm-shake" aria-hidden="true"/>
    <div className="sm-agent" aria-hidden="true">
      <span className="sm-sonar"><i/><i/><i/></span>
      <canvas/>
      <svg className="sm-flat" viewBox={'0 0 '+agentBox+' '+agentBox}>
        <polygon points={flatOutline('pointer',rest(agentSpin),agentSize,agentBox,-.17)} fill="#1b2227"/>
        <polygon points={flatOutline('pointer',rest(agentSpin),agentSize,agentBox,-.036)} fill="#10d9d3"/>
        <polygon points={flatOutline('pointer',rest(agentSpin),agentSize,agentBox)} fill="#c3c1c0" stroke="#efeeee" strokeWidth=".4"/>
        <circle cx={lens.x} cy={lens.y} r={lens.r} fill="#07525a" stroke="#eef6f6" strokeWidth=".5"/>
        <circle cx={lens.x} cy={lens.y} r={lens.r*.35} fill="#7ff5ef"/>
      </svg>
      <b/>
    </div>
    <div className="sm-wand" aria-hidden="true">
      <canvas/>
      <svg className="sm-flat" viewBox={'0 0 '+wandBox+' '+wandBox}>
        <WandRod/>
        <polygon points={flatOutline('wand',rest(wandSpin),wandSize,wandBox)} fill="#ffcf4d" stroke="#a05bff" strokeWidth=".5" strokeLinejoin="round"/>
      </svg>
    </div>
    {busy&&stopButton&&<div className="sm-stop" data-submarine-control="" role="group" aria-label={ui('서브마린')}>
      <span role="status">{ui(waiting[phase])}</span>
      <button type="button" onPointerDown={e=>{if(e.button===0)submarineLock.stop('button');}} onClick={()=>submarineLock.stop('button')}>{ui('중지')}<kbd>{ui('Space')}</kbd></button>
    </div>}
  </div>;
}
function WandRod(){
  const a=project([0,-.3,0],rest(wandSpin),wandSize,wandBox),b=project([0,-1,0],rest(wandSpin),wandSize,wandBox);
  return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#8f6fe0" strokeWidth="1.7" strokeLinecap="round"/>;
}
