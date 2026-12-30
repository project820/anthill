/*
 * While the assistant works on the board, nobody else's hand does. One listener in front of the whole app decides
 * what still gets through: the pointer's movement, the panel marked data-submarine-control, and Space, which stops it.
 *
 * Import this file statically from main.tsx. Listeners on the same target run in the order they were added, so it has
 * to be there before the board adds its own shortcuts to the window.
 */
export type LockPhase='idle'|'working'|'confirm'|'ask';
export type StopReason='space'|'button';
export type Turn=string|number;
/** What the event is on. 'choice' covers selects, radios and sliders, which use the arrow keys. */
type Kind='text'|'choice'|'button'|'other';
export type LockInput={
  type:string;at:number;
  /** Inside the panel that stays usable. */
  control:boolean;kind:Kind;
  code?:string;repeat?:boolean;composing?:boolean;
  /** Control, Command or Option is down. */
  mod?:boolean;
  pointerId?:number;
  /** Zero for a click made with the keyboard. */
  detail?:number;
  /** The text about to be typed. */
  data?:string|null;
};
/** mute keeps the app from hearing a key the browser may still use; press clicks the button; tab goes to the panel. */
export type Verdict='pass'|'block'|'mute'|'press'|'tab'|'stop';
export type LockState={
  phase:LockPhase;turn:Turn|null;
  /** Turns that were stopped. Whatever arrives late for them never takes the board again. */
  stopped:readonly Turn[];
  /** Keys whose press was used up here. Their repeats and their release belong to nobody else. */
  keys:readonly string[];
  /** Presses that began while the board was locked, and those that began before. */
  held:readonly number[];prior:readonly number[];
  /** The click that completes a used-up press is still to come. */
  tail:boolean;
  /** When a press was last used up, for the double click it could become part of. */
  pressed:number;
};
export const idleLock:LockState={phase:'idle',turn:null,stopped:[],keys:[],held:[],prior:[],tail:false,pressed:-Infinity};

export function lockSet(state:LockState,phase:LockPhase,turn:Turn):{state:LockState;ok:boolean}{
  if(phase==='idle')return {state:{...state,phase,turn:null},ok:true};
  if(state.stopped.includes(turn))return {state,ok:false};
  return {state:{...state,phase,turn},ok:true};
}
export function lockStop(state:LockState):LockState{
  if(state.phase==='idle'||state.turn===null)return state;
  return {...state,phase:'idle',turn:null,stopped:[...state.stopped,state.turn].slice(-256)};
}

const without=<T,>(list:readonly T[],item:T)=>list.filter(x=>x!==item);
const withKey=(state:LockState,code:string):LockState=>state.keys.includes(code)?state:{...state,keys:[...state.keys,code]};
const editing=new Set(['KeyA','KeyC','KeyV','KeyX','KeyZ','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Backspace','Delete']);
const browser=new Set(['KeyR','KeyW','KeyQ','KeyM','KeyH']);
const doublePress=600;

export function lockStep(state:LockState,e:LockInput):{state:LockState;verdict:Verdict}{
  const locked=state.phase!=='idle',outside=e.control?'pass':'block';
  const say=(verdict:Verdict,next=state)=>({state:next,verdict});
  switch(e.type){
    case 'keydown':return keyDown(state,e);
    case 'keyup':{
      const code=e.code??'';
      return state.keys.includes(code)?say('block',{...state,keys:without(state.keys,code)}):say('pass');
    }
    case 'beforeinput':
      // An input method can deliver the space on its own, after the key itself was refused.
      if(state.keys.includes('Space')&&e.data?.endsWith(' '))return say('block');
      return say(locked?outside:'pass');
    case 'pointerdown':{
      const id=e.pointerId??0;
      if(!locked)return say('pass',{...state,tail:false,held:without(state.held,id),prior:e.control?state.prior:[...without(state.prior,id),id]});
      const next={...state,tail:false,held:[...without(state.held,id),id]};
      return e.control?say('pass',next):say('block',{...next,pressed:e.at});
    }
    case 'pointerup':case 'pointercancel':{
      const id=e.pointerId??0;
      if(!state.held.includes(id))return say('pass',{...state,prior:without(state.prior,id)});
      return say(outside,{...state,held:without(state.held,id),tail:e.type==='pointerup',pressed:e.control?state.pressed:e.at});
    }
    case 'mousedown':return say(locked||state.held.length?outside:'pass');
    // A drag from before the lock has to hear its end, or it would stay on the pointer.
    case 'mouseup':case 'touchend':case 'touchcancel':return say(state.held.length||state.tail?outside:'pass');
    case 'touchmove':return say(locked&&!state.prior.length?outside:'pass');
    case 'click':case 'auxclick':
      if(locked)return say(outside);
      return state.tail&&e.detail!==0?say(outside,{...state,tail:false}):say('pass');
    case 'dblclick':return say(locked||e.at-state.pressed<doublePress?outside:'pass');
    case 'contextmenu':return say(locked||state.held.length||state.tail?outside:'pass');
    // The app takes anything pasted beside a text field as something for the board.
    case 'paste':case 'cut':return say(!locked||e.control&&e.kind==='text'?'pass':'block');
    case 'dragstart':case 'dragenter':case 'dragover':case 'drop':return say(locked?'block':'pass');
    default:return say(locked?outside:'pass');
  }
}

function keyDown(state:LockState,e:LockInput):{state:LockState;verdict:Verdict}{
  const code=e.code??'',used=withKey(state,code);
  if(state.phase==='idle'){
    if(!state.keys.includes(code))return {state,verdict:'pass'};
    // A key that reports a fresh press was let go somewhere this window could not see.
    return e.repeat?{state,verdict:'block'}:{state:{...state,keys:without(state.keys,code)},verdict:'pass'};
  }
  const typing=e.control&&e.kind==='text';
  if(code==='Space'&&!e.mod&&!(state.phase==='ask'&&typing))
    return e.repeat?{state:used,verdict:'block'}:{state:lockStop(used),verdict:'stop'};
  if(e.mod&&browser.has(code)||code==='F5'||code==='F12')return {state,verdict:'mute'};
  if(code==='Tab'&&!e.mod)return e.control?{state,verdict:'pass'}:{state:used,verdict:'tab'};
  if(typing){
    if(e.composing)return {state,verdict:'pass'};
    if(e.repeat&&(code==='Enter'||code==='NumpadEnter'))return {state:used,verdict:'block'};
    if(!e.mod||editing.has(code))return {state,verdict:'pass'};
  }else if(e.control&&!e.mod){
    if(e.kind==='choice'&&code.startsWith('Arrow'))return {state,verdict:'pass'};
    if(e.kind==='button'&&!e.repeat&&(code==='Enter'||code==='NumpadEnter'))return {state:used,verdict:'press'};
  }
  return {state:used,verdict:'block'};
}

const always=['keydown','keyup','beforeinput','paste','cut','pointerdown','pointerup','pointercancel','mousedown','mouseup',
  'click','auxclick','dblclick','contextmenu','dragstart','dragenter','dragover','drop'];
/** Listening to these at all makes scrolling wait for the page, so it only happens while the board is locked. */
const whileLocked=['wheel','touchstart','touchmove','touchend','touchcancel'];
const panel='[data-submarine-control]';
const choices='select,input:is([type=radio],[type=checkbox],[type=range])';
const buttons='button,a[href],summary,[role=button],input:is([type=button],[type=submit],[type=reset])';
const texts='input,textarea,[contenteditable]:not([contenteditable=false])';

/** The element itself, also when it sits inside a shadow root. */
function aimed(event:Event):Element|null{
  const at=(event.composedPath?.()[0]??event.target) as Node|null;
  if(!at||typeof (at as Element).closest==='function')return at as Element|null;
  return at.parentElement??null;
}
function describe(event:Event):LockInput{
  const el=aimed(event),e=event as Event&Partial<KeyboardEvent>&Partial<PointerEvent>&Partial<InputEvent>;
  const kind:Kind=!el?'other':el.closest(choices)?'choice':el.closest(buttons)?'button':el.closest(texts)?'text':'other';
  // Pinching on a trackpad arrives as a wheel with Control and would enlarge the whole page.
  const place=el?.closest<HTMLElement>(panel),scrolls=e.type==='wheel'||e.type.startsWith('touch');
  // A panel that is only read may be scrolled. What can be pressed in it waits like the board.
  const control=!!place&&!(e.type==='wheel'&&(event as WheelEvent).ctrlKey)&&(place.dataset?.submarineControl!=='read'||kind==='other'||scrolls);
  return {type:e.type,at:e.timeStamp,control,kind,
    code:e.code||(e.key===' '?'Space':e.key),repeat:e.repeat,composing:e.isComposing||e.keyCode===229,
    // On its own, Option types characters. It only counts as a shortcut together with Space or outside a text field.
    mod:e.metaKey||e.ctrlKey||!!e.altKey&&(kind!=='text'||e.code==='Space'),
    pointerId:e.pointerId,detail:e.detail as number|undefined,data:e.data};
}

export type SubmarineLock=ReturnType<typeof createSubmarineLock>;
export function createSubmarineLock(host:Window){
  let state=idleLock,listening=false;
  const heard=new Set<(reason:StopReason,turn:Turn)=>void>();
  const active={capture:true,passive:false};
  function settle(next:LockState){
    state=next;
    const locked=state.phase!=='idle',root=host.document.documentElement;
    if(locked)root.dataset.submarineLock=state.phase;else delete root.dataset.submarineLock;
    if(locked===listening)return;
    listening=locked;
    for(const type of whileLocked)locked?host.addEventListener(type,receive,active):host.removeEventListener(type,receive,active);
  }
  function stop(reason:StopReason){
    const turn=state.turn;
    if(state.phase==='idle'||turn===null)return false;
    settle(lockStop(state));
    tell(reason,turn);
    return true;
  }
  /** The board is already free when this runs, whatever the listeners do. */
  function tell(reason:StopReason,turn:Turn){for(const fn of [...heard])fn(reason,turn);}
  function receive(event:Event){
    const turn=state.turn,{state:next,verdict}=lockStep(state,describe(event));
    if(next!==state)settle(next);
    if(verdict==='pass')return;
    event.stopImmediatePropagation();
    if(verdict==='mute')return;
    if(event.cancelable)event.preventDefault();
    if(verdict==='stop')tell('space',turn!);
    else if(verdict==='press')aimed(event)?.closest<HTMLElement>(buttons)?.click();
    else if(verdict==='tab')host.document.querySelector<HTMLElement>(panel+':not([data-submarine-control=read]) :is(button,input,textarea,select,a[href]):not(:disabled)')?.focus();
  }
  /** Lets the hand on the board finish the ordinary way before the board is taken from it. */
  function letGo(){
    const focused=host.document.activeElement as HTMLElement|null;
    // A name being typed is kept the way it is when focus moves on. A page inside a frame would keep Space to itself.
    if(focused&&!focused.closest(panel)&&focused.matches(texts+',iframe'))focused.blur();
    if(!state.prior.length)return;
    // Escape is what every drag on the board already listens to.
    const escape=typeof KeyboardEvent==='function'?new KeyboardEvent('keydown',{key:'Escape',code:'Escape',cancelable:true})
      :Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape',code:'Escape'});
    host.dispatchEvent(escape);
  }
  const forget=()=>{state={...state,keys:[]};};
  for(const type of always)host.addEventListener(type,receive,true);
  host.addEventListener('blur',forget);
  return {
    get phase(){return state.phase;},
    get turn(){return state.turn;},
    /** False when this turn was already stopped. The board then stays with whoever has it. */
    set(phase:LockPhase,turn:Turn){
      if(phase!=='idle'&&state.phase==='idle'&&!state.stopped.includes(turn))letGo();
      const next=lockSet(state,phase,turn);
      if(next.ok)settle(next.state);
      return next.ok;
    },
    stop,
    onStop(fn:(reason:StopReason,turn:Turn)=>void){heard.add(fn);return ()=>{heard.delete(fn);};},
    destroy(){
      settle({...idleLock});heard.clear();
      for(const type of always)host.removeEventListener(type,receive,true);
      host.removeEventListener('blur',forget);
    },
  };
}

/** The one lock of this window. Outside a browser it only keeps the state. */
export const submarineLock=createSubmarineLock(typeof window!=='undefined'&&window.document?.documentElement?window
  :Object.assign(new EventTarget(),{document:{activeElement:null,documentElement:{dataset:{}},querySelector:()=>null}}) as unknown as Window);
