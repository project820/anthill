/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useSyncExternalStore,type ReactElement} from 'react';
import {BorderBeam} from 'border-beam';
import {MetalFx} from 'metal-fx';
import {Orb} from './Doing.tsx';
import {shapePath} from './shapes.ts';

// How strongly work in progress shines, from 0 to 2. A taste of whoever is looking, so it stays out of the board.
const place='anthill.glow',told=new Set<()=>void>();
let level=1;
try{const kept=localStorage.getItem(place),n=Number(kept);if(kept&&n>=0&&n<=2)level=n;}catch{/* Without storage it is the usual. */}
const paint=()=>document.documentElement.style.setProperty('--glow',String(level));
if(typeof document!=='undefined')paint();
export function setGlow(next:number){level=next;paint();try{localStorage.setItem(place,String(next));}catch{/* Kept until the window closes. */}for(const tell of told)tell();}
export const useGlow=()=>useSyncExternalStore(tell=>{told.add(tell);return ()=>told.delete(tell);},()=>level,()=>1);

/** Light running along the edge of what is being made. It lies over its place and takes no clicks. */
export function Beam({radius}:{radius:number}){
  const glow=useGlow();
  return glow?<BorderBeam className="beam" size="md" theme="auto" colorVariant="colorful" strength={Math.min(1,glow)} brightness={1.3+.26*glow} saturation={1.2+.1*glow} glowSize={1+Math.max(0,glow-1)*.4}
    borderRadius={radius} aria-hidden="true"><span className="beam-fill" style={{borderRadius:radius}}/></BorderBeam>:null;
}
/** Colors turning and light running inside what is being made. Nothing leaves its outline. */
export const Aurora=({outline,radius}:{/** The path of the shape. */outline:string;/** Corners of a box. Other shapes have no edge a beam could follow. */radius?:number})=>
  <span className="aurora" style={{clipPath:'path("'+outline+'")'}} aria-hidden="true"><i><b/></i>{radius!==undefined&&<Beam radius={radius}/>}</span>;
/** Kept for the two buttons everything leads to: starting a run, and seeing what came out of it. */
export const Metal=({children,preset='silver',off}:{children:ReactElement;preset?:'silver'|'gold';off?:boolean})=>
  off?children:<MetalFx variant="button" preset={preset} theme="auto" className="metal">{children}</MetalFx>;

/** The slider, over a sample that shines the way the nodes will. */
export function GlowSetting(){
  const glow=useGlow(),outline=shapePath('rounded',168,52,1);
  return <div className="glow-setting">
    <div className="glow-stage"><div className="flow-node is-live step-claimed glow-sample">
      <svg className="node-shape" width={168} height={52} aria-hidden="true"><path d={outline}/></svg>
      <Aurora outline={outline} radius={12}/>
      <span className="node-live"><span className="node-live-now"><Orb state="composing" on="dark"/><b>{ui("답을 쓰는 중")}</b></span></span>
    </div></div>
    <div className="glow-level"><label><span>{ui("약하게")}</span><input type="range" min={0} max={200} step={5} value={Math.round(glow*100)} aria-label={ui("작업 중인 노드의 빛 세기")} aria-valuetext={glow?Math.round(glow*100)+'%':ui('끔')} onChange={e=>setGlow(Number(e.target.value)/100)}/><span>{ui("화려하게")}</span></label>
      <output>{glow?Math.round(glow*100)+'%':ui('끔')}</output><button type="button" disabled={glow===1} onClick={()=>setGlow(1)}>{ui("보통으로")}</button></div>
  </div>;
}
