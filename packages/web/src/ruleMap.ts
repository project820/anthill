import { contrastText, getTheme, luminance, tr, type AppLocale, type Flow, type FlowDoc, type FlowNode, type LayoutDir } from '@aflow/core';
import type { ProjectRules, RulesHarness } from '../../server/src/project-rules.types.ts';

import { projectDate, projectNumber } from './sessions.ts';

export type Rule=ProjectRules['rules'][number];
export type Observation=ProjectRules['events'][number];
export type Source=ProjectRules['sources'][number];
export type Verdict='일치'|'불일치'|'확인 불가'|'해당 없음';
export type Comparison={rule:Rule; verdict:Verdict; explanation:string; evidence:Observation[]; related?:boolean};
export const PAGE_SIZE=5;

const verdictReason='확인할 수 있는 호출과 결과가 부족합니다.';

// These associations only help readers find evidence. They cannot prove
// instructions were loaded, approvals were granted or an agent was independent.
function relatedTools(text:string,events:Observation[]){
  const topics=[
    [/\bMCP\b/i,/^mcp__/i],
    [/스킬|\bskills?\b/i,/^skill$/i],
    [/위임|검토|서브에이전트|\b(review|delegate|subagent)\b/i,/^(agent|task|spawn_agent|wait_agent|send_input|.*__spawn_agent)$/i],
    [/검색|자료 조사|\bsearch\b/i,/^(web_search|websearch|grep|glob|.*__web_search|.*__firecrawl_search)$/i],
    [/편집|수정|\b(edit|write)\b/i,/^(edit|write|multiedit|apply_patch)$/i],
    [/테스트|빌드|\b(test|build)\b/i,/^(command:.*\b(test|build|pytest)\b)$/i],
  ];
  const names=topics.filter(([pattern])=>pattern.test(text)).map(([,name])=>name);
  return events.filter(e=>names.some(re=>re.test(e.key??e.label)) || e.mentions?.some(name=>{
    if(name.startsWith('하위 작업'))return /위임|검토|서브에이전트|subagent/i.test(text);
    if(name.startsWith('Conductor'))return text.toLowerCase().includes(name.split(' ')[1]);
    if(name==='스킬 문서')return /스킬|SKILL\.md/i.test(text);
    if(name==='패치 편집')return /편집|수정|apply_patch/i.test(text);
    if(name==='셸 명령')return /셸 명령|exec_command/.test(text);
    return text.toLowerCase().includes(name.toLowerCase());
  }));
}
export function eventMention(name:string,locale:AppLocale){
  switch(name){
    case '하위 작업 위임':case '하위 작업 대기':case '스킬 문서':case '패치 편집':case '셸 명령':
      return tr(locale,name);
    default:return name;
  }
}
export function eventName(e:Observation,locale:AppLocale='ko') {
  if(e.mentions?.length)return e.label+' · '+eventMention(e.mentions[0],locale);
  if(e.key?.startsWith('command:')){
    const command=e.key.slice(8);
    return e.exact?command:tr(locale,'{0} · 인자 생략',command);
  }
  if(e.kind==='start' && e.label==='턴 시작' || e.kind==='complete' && e.label==='턴 종료' || e.kind==='abort' && e.label==='턴 중단')return tr(locale,e.label);
  return e.label;
}
export const hasEventResult=(e:Observation)=>e.kind==='call'||e.kind==='result';
export function eventResult(e:Observation,locale:AppLocale='ko'){
  if(e.kind==='call')return tr(locale,'호출');
  if(e.kind!=='result')return eventName(e,locale);
  if(e.reportedExit!==undefined)return tr(locale,'출력 내 종료 코드 {0}',e.reportedExit);
  return tr(locale,e.outcome==='success'?'성공':e.outcome==='failure'?'실패':'결과 수신 · 성공 여부 미확인');
}

const noteSuffixes=[
  '{0}의 절대 경로를 확인할 수 없어 기본 위치를 읽습니다.',
  '{0}의 위치를 확인할 수 없습니다.',
  '{0}은(는) 링크, 비정상 파일 또는 읽기 한도로 인해 생략했습니다.',
  '{0}의 안정된 텍스트를 확인할 수 없습니다.',
  '{0}에서 민감하거나 한도를 넘은 후보를 생략했습니다.',
  '{0}을(를) 텍스트로 읽을 수 없습니다.',
  '{0}에서 후보 파일을 찾지 못했습니다.',
] as const;
/** Render the server's fixed notes and carry source file references through untouched. */
export function ruleNote(message:string,locale:AppLocale){
  for(const source of noteSuffixes){
    const suffix=source.slice(3);
    if(message.endsWith(suffix))return tr(locale,source,message.slice(0,-suffix.length));
  }
  return tr(locale,message);
}

// Check one explicit obligation against positive evidence only. A shell tool
// returning, a mention in prose, or a missing log is not evidence of success.
export function compareRule(rule:Rule,events:Observation[],harness:RulesHarness):Comparison {
  const text=rule.text.trim();
  const scope=/^\[(Codex|Claude(?: Code)?)\]\s*/i.exec(text);
  const body=text.slice(scope?.[0].length??0).trim();
  const toolName=/`(mcp__[a-zA-Z0-9_.-]+|Skill|Read|Edit|Write|Bash|exec_command|spawn_agent)`/.exec(body)?.[1];
  const key=rule.key;
  const matches=events.filter(e=>(e.kind==='call'||e.kind==='result') &&
    (key?e.key===key:!!toolName && e.label===toolName));
  const answer=(verdict:Verdict,explanation:string):Comparison=>({rule,verdict,explanation,evidence:matches});
  if(scope && scope[1].toLowerCase().startsWith('codex')!==(harness==='codex'))
    return {...answer('해당 없음','문서에 다른 에이전트 전용으로 표시된 항목입니다.'),evidence:[]};
  const name=key?.startsWith('command:')?key.slice(8):toolName;
  if(!name || !matches.length) {
    const related=name?events.filter(e=>e.mentions?.includes(name)):relatedTools(rule.text,events);
    return {...answer('확인 불가',related.length?'관련된 도구 기록입니다. 이 규칙을 지켰다는 증거로 단정할 수 없습니다.':
      name?verdictReason:'원문과 대조할 명시적인 명령 또는 도구 이름이 없습니다.'),related:true,evidence:related};
  }
  if(rule.kind==='condition')return answer('확인 불가','이 조건의 적용 여부는 사람이 확인해야 합니다.');
  const token='`'+name+'`';
  // Only whole, unqualified statements are eligible. No substring/LLM matching.
  const instruction=body.replace(token,'@').replace(/[.!。]$/,'').trim();
  const banned=/^(?:(?:do not|never) (?:run|call|use) @|@(?:을|를)?\s*(?:실행|사용|호출)(?:을 |을| )?(?:금지(?:한다)?|하지 않는다))$/i.test(instruction);
  const required=/^(?:(?:(?:must|always) )?(?:run|call|use) @|(?:반드시 )?@(?:을|를)?\s*(?:반드시 )?(?:실행|사용|호출)(?:한다|하세요|해야 한다| 필수)?)$/i.test(instruction);
  if(!banned&&!required)return answer('확인 불가',matches.length?'관련 기록을 찾았습니다. 조건 전체를 확인해 주세요.':'실행 의무나 금지 범위를 특정할 수 없습니다.');
  const attempted=matches.filter(e=>e.kind==='call' && (!key||e.exact));
  if(!attempted.length)return answer('확인 불가',verdictReason);
  if(banned)return answer('불일치','현재 지침에서 금지한 호출이 세션 기록에 있습니다.');
  const call=attempted.at(-1)!;
  const after=events.slice(events.lastIndexOf(call)+1);
  const result=after.filter(e=>e.kind==='result' && call.callId && call.callId===e.callId &&
    e.evidence.line>=call.evidence.line && Date.parse(e.at)>=Date.parse(call.at)).at(-1);
  if(key?.startsWith('command:') && after.some(e=>e.kind==='call' &&
    (/^(edit|write|multiedit|apply_patch)$/i.test(e.key??'') || /^(edit|write|multiedit|apply_patch)$/i.test(e.label) || e.mentions?.includes('패치 편집'))))
    return answer('확인 불가','검사 시작 후 수정 호출이 있습니다. 현재 판본은 재검사가 필요합니다.');
  if(!result || key && (!result.exact || result.key!==key) || !key && result.label!==toolName)
    return answer('확인 불가','호출은 확인했습니다. 마지막 호출의 결과는 미확인입니다.');
  return result.outcome==='success'?answer('일치','현재 문구와 일치하는 마지막 호출과 성공 결과입니다. 당시 지침 전달은 미확인입니다.'):
    answer('확인 불가',result.outcome==='failure'?'호출은 확인했습니다. 마지막 결과는 실패입니다.':'호출은 확인했습니다. 마지막 결과는 미확인입니다.');
}

export function ruleTitle(rule:Rule,locale:AppLocale='ko') {
  const title=rule.text.replace(/[*`]/g,'').replace(/\s+/g,' ').trim()||rule.title;
  return rule.ordinal===undefined ? title : projectNumber(rule.ordinal,{useGrouping:false},locale)+'. '+title;
}
const shorten=(text:string,n:number)=>Array.from(text).length>n?Array.from(text).slice(0,n-1).join('')+'…':text;
export const ruleKinds={step:'절차',condition:'조건',command:'명령',rule:'지침'};
export function eventId(e:Observation){
  return [e.callId??e.evidence.byteOffset??e.evidence.line,e.at,e.kind,e.evidence.record].join('/');
}
export function timeOf(at:string,locale:AppLocale='ko'){
  return projectDate(at,{hourCycle:locale==='ko'?'h23':undefined,hour:'2-digit',minute:'2-digit',second:'2-digit'},locale);
}
export type GraphItem={comparison?:Comparison;event?:Observation;description?:string};
export type RuleGraph={doc:FlowDoc;items:Map<string,GraphItem>;ordered:boolean};

// Only contiguous numbered steps from a single list have a documented order.
export function follows(a:Rule|undefined,b:Rule) {
  return !!a && a.source===b.source && a.section===b.section && a.ordinal!==undefined &&
    b.ordinal===a.ordinal+1 && a.line+1===b.line;
}

// These three columns are a projection. IDs and positions never enter the
// editor, the run engine, the board_sync stream or the persisted document.
export function ruleGraph(flow:Flow,layout:LayoutDir,source:Source|undefined,rows:Comparison[],session:boolean,trace?:Observation[],locale:AppLocale='ko'):RuleGraph {
  const theme=getTheme(flow.theme);
  const dark=luminance(flow.canvas?.color??theme.canvas)<0.20;
  const stroke=dark?'#b7c5d4':'#516174';
  const colors:Record<Verdict,string>=dark?
    {'일치':'#44d4a2','불일치':'#ff7666','확인 불가':'#ffbf54','해당 없음':'#b9c0c9'}:
    {'일치':'#08744d','불일치':'#bc261a','확인 불가':'#9b5800','해당 없음':'#515c6d'};
  const doc:FlowDoc={flow:{...flow,layout,mode:'concept',arrange:'free'},nodes:[],edges:[]};
  const items=new Map<string,GraphItem>();
  let ordered=false;
  const node=(id:string,title:string,kind:FlowNode['kind'],col:number,row:number,item:GraphItem,width:number,accent?:string)=>{
    const lr=layout==='LR';
    const height=kind==='start'||kind==='end'?48:64;
    const x=(lr?col*246:row*234)-width/2, y=(lr?row*108:col*140)-height/2;
    doc.nodes.push({id,title,kind,body:'',order:doc.nodes.length,x,y,pinned:false,parent:null,
      style:{width,...(accent?{fill:accent,text:contrastText(accent),shape:'rounded'}:{})}});
    items.set(id,item);
  };
  const line=(a:string,b:string,item:GraphItem,color:string,solid:boolean,arrow=true)=>{
    const id='link-'+a+'-'+b;
    doc.edges.push({id,source:a,target:b,label:'',description:item.description&&tr(locale,item.description),
      style:{pattern:solid?'solid':'dashed',width:solid?3:2,color,arrow:arrow?'end':'none'}});
    items.set(id,item);
  };
  if(trace){
    // Split into short runs. Order represents observation time, not causality.
    let last='';
    trace.forEach((event,i)=>{
      const id=eventId(event);
      const col=i%3,row=Math.floor(i/3);
      const item={event};
      const accent=event.outcome==='success'?colors['일치']:event.outcome==='failure'?colors['불일치']:undefined;
      const name=eventName(event,locale),result=eventResult(event,locale);
      node(id,(hasEventResult(event)?shorten(name,17)+' · '+result:name)+' · '+timeOf(event.at,locale),event.kind==='start'?'start':
        event.kind==='call'?'agent':'task',col,row*1.55,item,176,accent);
      if(last)line(last,id,{event,description:'이전 항목 다음에 관측된 기록입니다.'},stroke,true);
      last=id;
    });
  }else if(source&&rows.length){
    const positions:{col:number;row:number}[]=[];
    rows.forEach(({rule},i)=>{
      const linked=follows(rows[i-1]?.rule,rule);
      if(linked)ordered=true;
      positions.push({col:linked?positions[i-1].col+1:1,row:i?positions[i-1].row+(linked?0:1):0});
    });
    const mid=positions.at(-1)!.row/2;
    const src='source-'+source.id;
    node(src,shorten(source.label,22),'start',0,mid*1.25,{description:'이 문서에서 표시할 규칙을 추렸습니다.'},166);
    rows.forEach((comparison,i)=>{
      const {rule,verdict}=comparison;
      const id='rule-'+rule.id;
      const title=shorten(ruleTitle(rule,locale),rule.kind==='condition'?19:25);
      const item={comparison};
      const certain=verdict==='일치'||verdict==='불일치';
      const label=tr(locale,verdict==='확인 불가'&&comparison.evidence.length?'근거 검토':verdict);
      const {col,row}=positions[i];
      const prior=rows[i-1];
      const chain=col>1||positions[i+1]?.col>1;
      const linked=col>1;
      const kind=rule.kind==='condition'?'decision':rule.kind==='command'?'task':'agent';
      node(id,session&&chain?label+' · '+shorten(title,16):title,kind,col,row*1.25,item,196,
        session&&chain&&certain?colors[verdict]:undefined);
      if(linked){
        line('rule-'+prior.rule.id,id,{...item,description:'문서의 연속된 번호 순서입니다. 실제 실행 순서는 실제 경로에서 확인하세요.'},stroke,false);
      }else{
        line(src,id,{...item,description:'문서에 포함된 항목입니다. 실행 순서를 뜻하지 않습니다.'},stroke,false,false);
      }
      if(session&&!chain){
        const end='status-'+rule.id;
        node(end,label,'note',2,row*1.25,item,132,colors[verdict]);
        line(id,end,{...item,description:comparison.explanation},colors[verdict],certain,certain);
      }
    });
  }
  return {doc,items,ordered};
}
