import { ui } from './i18n.ts';
import type {Usage} from './partUsage.ts';
import {canvasNumber} from './diagram.ts';
import {Fragment,useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Controller} from './BrainPanel.tsx';
import {IssueBadge} from './IssueBadge.tsx';
import {nextIssue} from './brainDiscussion.ts';
import {isContextEditor} from './commentTarget.ts';

function usageCaption(item: Usage) {
  const role = item.kind==='settings' ? ui(item.fields.length===1?'설정 1개':'설정 {0}개',canvasNumber(item.fields.length))
    : item.kind==='shared' ? ui('공유 자료') : item.kind==='connected' ? ui('연결 항목')
    : item.steps.length ? ui('단계 근거') : ui('원문 항목');
  const uses = item.steps.length ? ui(item.steps.length===1?'사용처 1곳':'사용처 {0}곳',canvasNumber(item.steps.length)) : '';
  const readers = item.readers.length ? ui(item.readers.length===1?'참조 1곳':'참조 {0}곳',canvasNumber(item.readers.length)) : '';
  return [role,uses,readers].filter(Boolean).join(' · ');
}

type Rect=Pick<DOMRect,'left'|'top'|'right'|'bottom'>;
export function placePopover(node:Rect,frame:Rect,width:number,height:number){
  const gap=10,left=frame.left+gap,right=frame.right-gap-width;
  const top=frame.top+gap,bottom=frame.bottom-gap-height;
  let x=node.right+gap,y=node.top;
  if(x>right){
    x=node.left-gap-width;
    if(x<left){
      x=(node.left+node.right-width)/2;
      y=node.bottom+gap<=bottom?node.bottom+gap:node.top-gap-height;
    }
  }
  return {left:Math.max(left,Math.min(right,x)),top:Math.max(top,Math.min(bottom,y))};
}

export function popoverIndex(raw?:string){
  if(raw&&/^\d+$/.test(raw)&&Number.isSafeInteger(Number(raw)))return Number(raw);
}

export function NodeExcerpt({quote,source,pinned}:{quote:string;source:string;pinned:boolean}){
  return <>
    <small>{ui('내가 한 말')}</small>
    <blockquote>{quote}</blockquote>
    {pinned&&<details>
      <summary>{ui('전체 원문 대조')}</summary>
      <p>{quote?source.split(quote).map((text,i)=><Fragment key={i}>{i>0&&<mark>{quote}</mark>}{text}</Fragment>):source}</p>
    </details>}
  </>;
}

export function popoverKey(e:Pick<KeyboardEvent,'key'|'defaultPrevented'|'isComposing'|'keyCode'|'shiftKey'>){
  if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;
  if(e.key==='Escape')return 'dismiss';
  if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))return 'pin';
}

type Target={anchor:HTMLElement;trigger:HTMLElement;id:string;step?:number;link?:number};
type View=Target & {pinned:boolean};
const selector='[data-brain-ref],.react-flow__node[data-id]';
function targetOf(element:EventTarget|null):Target|undefined{
  if(!(element instanceof Element)||isContextEditor(element))return;
  const anchor=element.closest<HTMLElement>(selector);
  if(!anchor?.closest('.canvas'))return;
  const id=anchor.dataset.brainRef||anchor.dataset.id;
  if(!id)return;
  const trigger=element.closest<HTMLElement>('button,[tabindex],a[href]')??anchor;
  return {anchor,id,trigger:anchor.contains(trigger)?trigger:anchor,
    step:popoverIndex(anchor.dataset.brainStep),link:popoverIndex(anchor.dataset.brainLink)};
}

export function NodePopover({b}:{b:Controller}){
  const [view,setView]=useState<View>();
  const popup=useRef<HTMLDivElement>(null);
  const latest=useRef(b);
  const dismiss=useRef((_restore=false)=>{});
  const uid=useId();
  useLayoutEffect(()=>{latest.current=b;},[b]);

  useEffect(()=>{
    let active:View|undefined,timer:number|undefined,returning=false;
    const inside=(el:EventTarget|null)=>el instanceof Node&&popup.current?.contains(el);
    function close(restore=false){
      window.clearTimeout(timer);
      if(!active)return;
      const previous=active;
      active=undefined;
      setView(undefined);
      if(restore&&previous.pinned&&previous.trigger.isConnected){
        returning=true;
        previous.trigger.focus({preventScroll:true});
        returning=false;
      }
    }
    dismiss.current=close;
    function show(t:Target,pinned:boolean){
      window.clearTimeout(timer);
      const node=latest.current.nodes.find(n=>n.id===t.id);
      // Hovering says something only when there is more to read than the title.
      if(!t.anchor.isConnected||!node||!pinned&&!latest.current.index.entries.has(t.id)&&!node.body?.trim())return;
      active={...t,pinned};
      setView(active);
    }
    function over(e:PointerEvent){
      if(active?.pinned||e.pointerType==='touch'||e.buttons||document.querySelector('.comment-popover'))return;
      if(inside(e.target)){window.clearTimeout(timer);return;}
      const t=targetOf(e.target);
      if(!t||t.anchor===targetOf(e.relatedTarget)?.anchor)return;
      window.clearTimeout(timer);
      if(active?.anchor!==t.anchor){
        close();
        timer=window.setTimeout(()=>show(t,false),300);
      }
    }
    function out(e:PointerEvent){
      if(active?.pinned||inside(e.relatedTarget))return;
      const t=targetOf(e.target);
      if(!inside(e.target)&&(!t||targetOf(e.relatedTarget)?.anchor===t.anchor))return;
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>close(),140);
    }
    function focus(e:FocusEvent){
      if(returning||inside(e.target))return;
      close();
      const t=targetOf(e.target);
      if(t&&e.target instanceof Element&&e.target.matches(':focus-visible'))show(t,false);
    }
    function pin(e:Event){
      const canvas=e.target;
      let t=targetOf(canvas);
      if(!t&&e instanceof KeyboardEvent&&canvas instanceof HTMLElement&&canvas.matches('.brain-canvas')){
        const selected=canvas.querySelector('.route-reference[data-selected=true]')??
          canvas.querySelector('.react-flow__node.selected');
        const anchor=targetOf(selected);
        if(anchor)t={...anchor,trigger:canvas};
      }
      if(!t||!latest.current.nodes.some(n=>n.id===t.id))return;
      e.preventDefault();
      e.stopPropagation();
      show(t,true);
    }
    function key(e:KeyboardEvent){
      if(!(e.target instanceof Element)||isContextEditor(e.target))return;
      const command=popoverKey(e);
      if(command==='dismiss'&&active){
        if(active.pinned||targetOf(e.target)?.anchor===active.anchor){e.preventDefault();e.stopPropagation();}
        close(true);
      }else if(command==='pin')pin(e);
    }
    function outside(e:Event){
      if(inside(e.target))return;
      close();
    }
    function detail(e:MouseEvent){
      if(!(e.target instanceof Element)||!e.target.closest('[data-brain-detail]'))return false;
      const t=targetOf(e.target);
      return !!t&&latest.current.nodes.some(n=>n.id===t.id);
    }
    function down(e:MouseEvent){
      if(detail(e))e.stopPropagation();
      else outside(e);
    }
    function click(e:MouseEvent){
      if(detail(e))pin(e);
      else outside(e);
    }
    const controller=new AbortController();
    const opts={capture:true,signal:controller.signal};
    document.addEventListener('pointerover',over,opts);
    document.addEventListener('pointerout',out,opts);
    document.addEventListener('focusin',focus,opts);
    document.addEventListener('keydown',key,opts);
    document.addEventListener('contextmenu',()=>close(),opts);
    document.addEventListener('anthill-show-detail',pin,opts);
    document.addEventListener('click',click,opts);
    document.addEventListener('pointerdown',down,opts);
    document.addEventListener('mousedown',down,opts);
    for(const name of ['dragstart','wheel','scroll'])document.addEventListener(name,outside,opts);
    window.addEventListener('resize',outside,opts);
    window.addEventListener('blur',()=>close(),{signal:controller.signal});
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[]);

  const node=view&&b.nodes.find(n=>n.id===view.id);
  useLayoutEffect(()=>{
    if(!view)return;
    const box=popup.current,canvas=view.anchor.closest('.canvas');
    if(!box||!canvas||!node){dismiss.current();return;}
    const {anchor,trigger,pinned}=view;
    let initial=anchor.getBoundingClientRect();
    const frame=canvas.getBoundingClientRect();
    const bounds={left:Math.max(0,frame.left),top:Math.max(0,frame.top),
      right:Math.min(window.innerWidth,frame.right),bottom:Math.min(window.innerHeight,frame.bottom)};
    box.style.maxWidth=Math.max(0,bounds.right-bounds.left-20)+'px';
    box.style.maxHeight=Math.max(0,bounds.bottom-bounds.top-20)+'px';
    function position(){
      if(!box)return;
      const p=placePopover(initial,bounds,box.offsetWidth,box.offsetHeight);
      box.style.left=p.left+'px';
      box.style.top=p.top+'px';
    }
    position();
    const observer=new ResizeObserver(position);
    observer.observe(box);
    // React Flow pans and animates via transforms, without scroll or resize events.
    let frameId:number;
    function watch(){
      const r=anchor.getBoundingClientRect();
      // Automatic keyboard panning can still be running when Shift+F10
      // opens a pinned panel. Follow its anchor until the viewport settles.
      const moved=r.x!==initial.x||r.y!==initial.y||r.width!==initial.width||r.height!==initial.height;
      const current=targetOf(anchor);
      if(!anchor.isConnected||!r.width||!r.height||!current||current.id!==view?.id||
        current.step!==view?.step||current.link!==view?.link||(!pinned&&moved)){
        dismiss.current(pinned&&!!box?.contains(document.activeElement));
        return;
      }
      if(moved){initial=r;position();}
      frameId=requestAnimationFrame(watch);
    }
    frameId=requestAnimationFrame(watch);
    const original=trigger.getAttribute('aria-describedby');
    if(pinned)box.focus({preventScroll:true});
    else trigger.setAttribute('aria-describedby',[original,uid].filter(Boolean).join(' '));
    return ()=>{
      cancelAnimationFrame(frameId);
      observer.disconnect();
      if(!pinned){
        if(original===null)trigger.removeAttribute('aria-describedby');
        else trigger.setAttribute('aria-describedby',original);
      }
    };
  },[view,!!node,uid]);

  if(!view||!node)return null;
  const {id,pinned,step,link}=view;
  const row=b.index.entries.get(id),part=row?.part;
  const projection=row&&b.projection?.source.id===row.turn.id?b.projection:undefined;
  const graph=projection?.graph;
  const usage=projection&&step===undefined&&link===undefined?b.usage?.get(id):undefined;
  const line=link===undefined?undefined:graph?.links[link];
  const stage=step===undefined?undefined:graph?.steps[step];
  const basis=line&&projection?.parts[line.basis]?.nodeId===id?line:undefined;
  const match=stage?.parts.some(i=>projection?.parts[i]?.nodeId===id)?stage:undefined;
  const title=basis&&graph?graph.steps[basis.from].title+' → '+graph.steps[basis.to].title:match?.title||node.title;
  const context=basis?.label??match?.actor;
  const next=row&&nextIssue(row.turn.outline?.parts??[],id,b.index.entries);
  function action(kind:'discuss'|'keep'|'open'|'next'|'select'){
    dismiss.current(kind!=='discuss'&&kind!=='next'&&kind!=='select');
    b.onNodeAction(id,kind,match?step:undefined,basis?link:undefined);
  }
  return createPortal(<div ref={popup} id={uid} key={id} className="brain-node-popover" data-pinned={pinned}
    role={pinned?'dialog':'tooltip'} aria-labelledby={pinned?uid+'-title':undefined} tabIndex={pinned?-1:undefined}>
    <header>
      <strong id={uid+'-title'}>{title}</strong>
      {pinned&&<button type="button" aria-label={ui('상세 닫기')} onClick={()=>dismiss.current(true)}>×</button>}
    </header>
    {context&&context!==title&&<p>{context}</p>}
    {usage&&<section className="usage-list">
      <strong>{usageCaption(usage)}</strong>
      {usage.fields.length>0&&<p>{usage.fields.join(' · ')}</p>}
      {usage.steps.map(i=>{
        const name=graph?.steps[i]?.title;
        return pinned?<button type="button" key={i} className="link-button"
          onClick={()=>{dismiss.current();b.inspectMap(id,i,undefined,true);}}>{name} ↗</button>:<p key={i}>{name}</p>;
      })}
      {usage.readers.map(reader=>{
        const name=b.nodes.find(n=>n.id===reader)?.title;
        return pinned?<button type="button" key={reader} className="link-button"
          onClick={()=>{dismiss.current();b.jump(reader);}}>{ui('참조 · {0}',name??'')} ↗</button>:<p key={reader}>{ui('참조 · {0}',name??'')}</p>;
      })}
    </section>}
    {row?<NodeExcerpt quote={row.part.quote} source={row.turn.text} pinned={pinned}/>:
      node.body&&node.body.trim()!==title.trim()&&<><small>{ui('아이디어')}</small><p>{node.body}</p></>}
    {part&&part.mark!=='none'&&<section>
      <IssueBadge kind={part.mark}/> <small>{ui('에이전트 의견')}</small>
      {part.decision&&<IssueBadge kind={part.decision}/>}
      {part.comment&&part.comment!==part.quote&&<p>{part.comment}</p>}
    </section>}
    {pinned?<footer>
      <button type="button" className="primary" disabled={b.disabled} onClick={()=>action('discuss')}>{ui('여기서 논의')}</button>
      {part&&part.mark!=='none'&&(part.decision?
        <button type="button" disabled={b.disabled} onClick={()=>action('open')}>{ui('다시 열기')}</button>:
        <button type="button" disabled={b.disabled} onClick={()=>action('keep')}>{ui('원안 유지')}</button>)}
      {next&&<button type="button" onClick={()=>action('next')}>{ui('다음 쟁점')}</button>}
      {b.current?.id!==id&&<button type="button" onClick={()=>action('select')}>{ui('선택')}</button>}
    </footer>:null}
  </div>,document.body);
}
