import { loadInitialLanguage } from '../loadLanguage.ts';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {SubmarineOverlay,type AgentCue} from '../SubmarineOverlay.tsx';
import {ui,useLanguage} from '../i18n.ts';
import {demoPreview,demoRequest,IntroPage} from './Page.tsx';
import {path,places,size,type Spot} from './places.ts';
import './intro.css';

/*
 * The board at the top of the page. The two pointers are those of the app. What is said and answered is written here,
 * so nothing is heard and nothing is sent.
 */
const nodes:Record<string,[string,string]>={ask:['예약 문의','전화와 인스타그램'],stock:['재고 확인','생크림과 딸기'],new:['예약금 확인','들어오면 제작 시작'],plan:['제작 일정 잡기','하루 열두 개까지'],pick:['픽업 안내','전날 저녁에 문자'],allergy:['알레르기 묻기','견과류, 우유, 달걀']};
type Scene={stage:'before'|'preview'|'saved';speaking:boolean;heard:string;answer:string;cue:[string,AgentCue['state'],string]|null};
const start:Scene={stage:'before',speaking:false,heard:'',answer:'무엇을 고칠까요?',cue:null};
const preview:Scene={stage:'preview',speaking:false,heard:'',answer:'재고 확인과 제작 일정 잡기 사이에 넣었습니다. 저장할까요?',cue:['new','pointing','미리보기']};
const phone='(max-width: 760px)';

function Stage(){
  const locale=useLanguage();
  const [calm]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [narrow,setNarrow]=useState(()=>matchMedia(phone).matches),[playing,setPlaying]=useState(!calm),[scene,setScene]=useState<Scene>(()=>calm?{...preview,heard:ui(demoRequest)}:start);
  const board=useRef<HTMLDivElement>(null),fit=useRef<HTMLDivElement>(null),inner=useRef<HTMLDivElement>(null),run=useRef(playing),seen=useRef(true),now=useRef<Record<string,Spot>>({}),k=useRef(1);
  const [,redraw]=useState(0),inserted=scene.stage!=='before',plan=places(narrow,inserted);
  useLayoutEffect(()=>{run.current=playing;});
  useEffect(()=>{
    const query=matchMedia(phone),turn=()=>setNarrow(query.matches);
    query.addEventListener('change',turn);
    const watch=new IntersectionObserver(([entry])=>{seen.current=entry.isIntersecting;});
    watch.observe(board.current!);
    return ()=>{query.removeEventListener('change',turn);watch.disconnect();};
  },[]);
  // The drawing keeps its measures and is made smaller as a whole where there is less room.
  useLayoutEffect(()=>{
    const measure=()=>{k.current=fit.current!.clientWidth/plan.width;inner.current!.style.scale=String(k.current);redraw(n=>n+1);};
    measure();
    const watch=new ResizeObserver(measure);
    watch.observe(fit.current!);
    return ()=>watch.disconnect();
  },[plan.width]);
  // The story. It stands still while it is paused, out of sight or in another tab.
  useEffect(()=>{
    let gone=false;
    const asked=ui(demoRequest);
    setScene(calm?{...preview,heard:asked}:start);
    const tick=()=>new Promise(next=>setTimeout(next,40)),going=()=>run.current&&seen.current&&!document.hidden;
    const wait=async(ms:number)=>{for(let left=ms;left>0&&!gone;){await tick();if(going())left-=40;}};
    const put=(more:Partial<Scene>)=>{if(!gone)setScene(old=>({...old,...more}));};
    const say=async(words:string)=>{let heard='';for(const letter of words){if(gone)break;heard+=letter;put({speaking:true,heard});await wait(60);}put({speaking:false});};
    void (async()=>{
      while(calm&&!run.current&&!gone)await tick();
      while(!gone){
        put(start);await wait(1300);
        await say(asked);await wait(260);
        put({cue:['stock','moving','재고 확인'],answer:'자리를 찾고 있습니다.'});await wait(1000);
        put({...preview,heard:asked});await wait(3000);
        await say(ui('저장해'));await wait(300);
        put({stage:'saved',answer:'저장했습니다.',cue:['new','done','저장']});await wait(3600);
      }
    })();
    return ()=>{gone=true;};
  },[calm,locale]);
  // Nodes and lines move together, so both are placed here and not by the style sheet.
  useLayoutEffect(()=>{
    const from={...now.current},began=performance.now(),jump=calm||Object.keys(plan.at).some(id=>!from[id]);
    let frame=0;
    const draw=(time:number)=>{
      const u=jump?1:Math.min(1,Math.max(0,(time-began)/420)),ease=1-(1-u)**3;
      for(const [id,to] of Object.entries(plan.at)){
        const a=from[id]??to,p={x:a.x+(to.x-a.x)*ease,y:a.y+(to.y-a.y)*ease};
        now.current[id]=p;
        inner.current?.querySelector<HTMLElement>('[data-node='+id+']')?.style.setProperty('translate',p.x+'px '+p.y+'px');
      }
      for(const line of inner.current?.querySelectorAll<SVGPathElement>('[data-line]')??[]){
        const [a,b]=line.dataset.line!.split(' ');
        line.setAttribute('d',path(now.current[a],now.current[b],narrow));
      }
      if(u<1)frame=requestAnimationFrame(draw);
    };
    draw(began);
    return ()=>cancelAnimationFrame(frame);
  },[narrow,inserted]);
  const {cue}=scene,spot=cue&&plan.at[cue[0]];
  const agent:AgentCue|null=cue&&spot?{at:{x:spot.x+size.width-22,y:spot.y+size.height-12},state:playing||calm||cue[1]==='done'?cue[1]:'paused',label:ui(cue[2]),...cue[1]==='pointing'&&{box:{...spot,...size}}}:null;
  const corner=()=>inner.current?.getBoundingClientRect()??{left:0,top:0};
  return <div className="stage-frame">
    <div ref={board} className="stage-board" data-stage={scene.stage} aria-hidden="true">
      <div ref={fit} className="stage-fit" style={{maxWidth:plan.width,aspectRatio:plan.width+'/'+plan.height}}>
        <div ref={inner} className="stage-inner" style={{width:plan.width,height:plan.height}}>
          <svg viewBox={'0 0 '+plan.width+' '+plan.height}>{plan.lines.map(([a,b])=><path key={a+b} data-line={a+' '+b} data-new={a==='new'||b==='new'||undefined}/>)}</svg>
          {Object.keys(nodes).filter(id=>plan.at[id]).map(id=><div key={id} data-node={id} className="stage-node"><i/><span><b>{ui(nodes[id][0])}</b><small>{ui(nodes[id][1])}</small></span></div>)}
        </div>
      </div>
      <SubmarineOverlay board={board} phase="idle" turn="intro" agent={agent} stopButton={false} onStop={()=>{}}
        toScreen={p=>{const at=corner();return {x:at.left+p.x*k.current,y:at.top+p.y*k.current};}}
        toFlow={p=>{const at=corner();return {x:(p.x-at.left)/k.current,y:(p.y-at.top)/k.current};}}/>
    </div>
    <div className="stage-bar">
      <span className="stage-mic" aria-hidden="true" data-speaking={scene.speaking||undefined}>{ui(scene.speaking?'말하는 중':'듣는 중')}</span>
      <p aria-hidden="true"><b>{scene.heard&&<q>{scene.heard}</q>}</b><span>{ui(scene.answer)}</span></p>
      <button type="button" title={ui(playing?'시연 멈추기':'시연 재생')} onClick={()=>setPlaying(!playing)}>{ui(playing?'시연 일시 정지':'재생')}</button>
    </div>
    <p className="stage-description">{ui(demoPreview)}</p>
    <p className="stage-note">{ui('정해 둔 말과 답으로 보여 주는 시연입니다. 소리를 듣거나 보내지 않습니다.')}<span> {ui('보드 위에서 마우스를 움직이면 매직 원드로 바뀝니다.')}</span></p>
  </div>;
}

void loadInitialLanguage().then(() => {
  createRoot(document.getElementById('intro')!).render(<IntroPage stage={<Stage/>}/>);
});
