import type {AppLocale} from './locale.ts';
import {tr} from './messages.ts';
import {normalizeEdge,normalizeNode} from './ops.ts';
import type {FlowDoc,FlowEdge,FlowNode,Port} from './types.ts';

/*
 * Boards to start from. Each one is an ordinary board: nodes with named inputs
 * and outputs, groups and lines. Nodes carry no coordinates; the canvas places them.
 */
type Socket=string|Partial<Port>&{label:string};
type Item={title:string;body?:string;in?:Socket[];out?:Socket[];group?:string;set?:Partial<FlowNode>};
/** from.output > to.input. The part after a dot is the label of a named socket. */
type Wire=string|[wire:string,set:Partial<FlowEdge>];
export type Template={id:string;label:string;title:string;summary:string;items:Record<string,Item>;wires:Wire[]};

const person:Partial<FlowNode>={kind:'approval'};
const work:Partial<FlowNode>={kind:'agent',agent:'codex'};
const choice=(...outcomes:string[]):Partial<FlowNode>=>({kind:'decision',agent:'codex',outcomes});
const result=(label:string):Socket=>({label,when:label,outcomeLabel:true});
const maybe:Partial<FlowEdge>={style:{pattern:'dashed'}};

export const templates:Template[]=[
  {id:'trip',label:'여행 계획',title:'우리 가족 여행',summary:'갈 곳을 고르고 예약과 준비로 이어집니다.',items:{
    pick:{title:'갈 곳 정하기'},
    wish:{title:'가고 싶은 곳',body:'가족마다 하나씩 적어요.',group:'pick',out:['후보']},
    limit:{title:'날짜와 예산',body:'언제, 얼마까지 쓸지 정해요.',group:'pick',out:['날짜','예산']},
    choose:{title:'함께 고르기',body:'이동 시간과 비용을 견줘 봐요.',group:'pick',in:['후보','날짜','예산'],out:['정한 곳','날짜']},
    book:{title:'예약'},
    ride:{title:'교통편',group:'book',in:['정한 곳','날짜'],out:['도착 시각']},
    stay:{title:'숙소',group:'book',in:['정한 곳','날짜'],out:['숙소 위치']},
    plan:{title:'하루 일정',in:['도착 시각','숙소 위치'],out:['할 일']},
    pack:{title:'짐 챙기기',body:'누가 무엇을 챙길지 적어요.',in:['할 일']},
    rain:{title:'비 오는 날에는?',body:'실내에서 즐길 곳 하나를 정해 둬요.'},
  },wires:['wish.후보>choose.후보','limit.날짜>choose.날짜','limit.예산>choose.예산','choose.정한 곳>ride.정한 곳','choose.날짜>ride.날짜',
    'choose.정한 곳>stay.정한 곳','choose.날짜>stay.날짜','ride.도착 시각>plan.도착 시각','stay.숙소 위치>plan.숙소 위치','plan.할 일>pack.할 일',['plan>rain',maybe]]},
  {id:'business',label:'사업 구상',title:'첫 제품 만들기',summary:'고객의 불편에서 제품과 가격까지 잇습니다.',items:{
    who:{title:'고객 이해'},
    customer:{title:'첫 고객',body:'가장 먼저 써 볼 사람을 정해요.',group:'who',out:['고객']},
    pain:{title:'겪는 불편',body:'직접 들은 사례 세 가지를 적어요.',group:'who',in:['고객'],out:['불편','지금 쓰는 방법']},
    make:{title:'제품'},
    idea:{title:'해결 방법',group:'make',in:['불편','지금 쓰는 방법'],out:['핵심 기능']},
    sample:{title:'작은 시제품',body:'가장 중요한 기능 하나만 만들어요.',group:'make',in:['핵심 기능'],out:['써 본 반응','만드는 비용']},
    price:{title:'가격',in:['만드는 비용','지금 쓰는 방법'],out:['판매가']},
    sell:{title:'처음 열 명에게 팔기',in:['써 본 반응','판매가']},
  },wires:['customer.고객>pain.고객','pain.불편>idea.불편','pain.지금 쓰는 방법>idea.지금 쓰는 방법','idea.핵심 기능>sample.핵심 기능','sample.만드는 비용>price.만드는 비용',
    'pain.지금 쓰는 방법>price.지금 쓰는 방법','sample.써 본 반응>sell.써 본 반응','price.판매가>sell.판매가']},
  {id:'story',label:'이야기',title:'고양이가 찾은 지도',summary:'인물과 사건이 결말로 모입니다.',items:{
    hero:{title:'주인공',body:'길 잃은 고양이. 이름은 무엇일까요?',out:['성격','바라는 것']},
    place:{title:'배경',body:'비 오는 항구 마을',out:['분위기']},
    event:{title:'사건'},
    start:{title:'지도를 발견하다',group:'event',in:['성격','분위기'],out:['궁금증']},
    trouble:{title:'모퉁이가 찢어져 있다',group:'event',in:['궁금증'],out:['방해','단서']},
    turn:{title:'뜻밖의 친구',group:'event',in:['단서'],out:['도움']},
    end:{title:'새로운 집',body:'마지막에 누구를 만나게 될까요?',in:['바라는 것','방해','도움']},
  },wires:['hero.성격>start.성격','place.분위기>start.분위기','start.궁금증>trouble.궁금증','trouble.단서>turn.단서','hero.바라는 것>end.바라는 것','trouble.방해>end.방해','turn.도움>end.도움']},
  {id:'meeting',label:'회의 정리',title:'주간 회의 정리',summary:'기록을 결정과 할 일로 나누고, 확인 뒤 공유합니다.',items:{
    notes:{title:'회의 기록',body:'회의에서 적은 글을 붙여넣거나 파일을 넣어요.',set:{kind:'note',answer:''},out:['기록']},
    record:{title:'회의 기록 읽기',body:'회의 기록을 읽고 참석자와 안건을 정리한다.',set:work,in:['기록'],out:['참석자','안건별 내용']},
    sort:{title:'나누기'},
    decide:{title:'결정한 것',body:'결정된 내용과 근거를 한 줄씩 적는다.',group:'sort',set:work,in:['안건별 내용'],out:['결정']},
    todo:{title:'할 일',body:'담당자와 기한이 있는 할 일만 뽑는다. 기한이 없으면 미정으로 적는다.',group:'sort',set:work,in:['안건별 내용','참석자'],out:['할 일']},
    check:{title:'내용 확인',set:person,in:['결정','할 일'],out:[{label:'좋아요',when:'approved'},{label:'고쳐 주세요',when:'rejected'}]},
    fix:{title:'고치기',body:'지적받은 부분을 고친다.',set:work,in:['고칠 곳'],out:['고친 내용']},
    share:{title:'공유용 글 만들기',body:'결정과 할 일을 짧은 글로 정리한다.',set:work,in:['확인한 내용']},
  },wires:['notes.기록>record.기록','record.안건별 내용>decide.안건별 내용','record.안건별 내용>todo.안건별 내용','record.참석자>todo.참석자','decide.결정>check.결정','todo.할 일>check.할 일',
    'check.좋아요>share.확인한 내용','check.고쳐 주세요>fix.고칠 곳','fix.고친 내용>share.확인한 내용']},
  {id:'intake',label:'신청 접수와 승인',title:'행사 참가 신청',summary:'서류가 모자라면 되돌아가고, 통과하면 알립니다.',items:{
    receive:{title:'신청 받기',out:['신청서','첨부 서류']},
    review:{title:'검토'},
    fit:{title:'참가 자격 보기',group:'review',in:['신청서'],set:choice('맞음','안 맞음'),out:[result('맞음'),result('안 맞음')]},
    papers:{title:'서류 확인',group:'review',in:['첨부 서류'],set:choice('다 있음','빠짐'),out:[result('다 있음'),result('빠짐')]},
    ask:{title:'빠진 서류 요청',in:['빠짐'],out:['다시 제출']},
    approve:{title:'최종 승인',set:person,in:['자격','서류'],out:[{label:'승인',when:'approved'},{label:'거절',when:'rejected'}]},
    welcome:{title:'참가 안내 보내기',in:['승인']},
    sorry:{title:'사유 알리기',in:['거절']},
  },wires:['receive.신청서>fit.신청서','receive.첨부 서류>papers.첨부 서류','fit.맞음>approve.자격','papers.다 있음>approve.서류','papers.빠짐>ask.빠짐','ask.다시 제출>receive',
    'approve.승인>welcome.승인','approve.거절>sorry.거절','fit.안 맞음>sorry.거절']},
  {id:'content',label:'글 만들기',title:'소개 글 쓰기',summary:'자료를 모아 쓰고, 마음에 들 때까지 다듬습니다.',items:{
    topic:{title:'주제와 독자',out:['주제','독자']},
    collect:{title:'자료'},
    facts:{title:'사실 모으기',group:'collect',in:['주제'],out:['자료','출처']},
    voice:{title:'말투 정하기',group:'collect',in:['독자'],out:['말투']},
    draft:{title:'초안 쓰기',in:['자료','말투','고칠 점'],out:['초안']},
    read:{title:'소리 내어 읽기',set:person,in:['초안'],out:[{label:'완성',when:'approved'},{label:'고칠 점',when:'rejected'}]},
    post:{title:'올리기',in:['글','출처']},
  },wires:['topic.주제>facts.주제','topic.독자>voice.독자','facts.자료>draft.자료','voice.말투>draft.말투','draft.초안>read.초안','read.고칠 점>draft.고칠 점','read.완성>post.글','facts.출처>post.출처']},
];

export function templateItems(template:Template,locale:AppLocale='ko'):{nodes:FlowNode[];edges:FlowEdge[]}{
  const keys=Object.keys(template.items),id=(key:string)=>'n_'+template.id+'_'+key;
  const groups=new Set(Object.values(template.items).flatMap(i=>i.group?[i.group]:[]));
  const sockets=(key:string,side:'in'|'out')=>(template.items[key][side]??[]).map((s,i):Port=>({id:side+'_'+(i+1),...(typeof s==='string'?{label:s}:s)}));
  const displayPorts=(ports:Port[])=>ports.map(port=>({...port,label:tr(locale,port.label)}));
  const nodes=keys.map((key,order)=>{
    const {title,body='',group,set}=template.items[key],inputs=sockets(key,'in'),outputs=sockets(key,'out');
    return normalizeNode({id:id(key),kind:groups.has(key)?'group':'draft',title:tr(locale,title),body:tr(locale,body),order,...(group&&{group:id(group)}),
      ...(inputs.length&&{inputs:displayPorts(inputs)}),...(outputs.length&&{outputs:displayPorts(outputs)}),...set});
  });
  const edges=template.wires.map((wire,i)=>{
    const [text,set]=typeof wire==='string'?[wire,{}]:wire;
    const [from,to]=text.split('>').map(end=>{const at=end.indexOf('.');return at<0?[end]:[end.slice(0,at),end.slice(at+1)];});
    // Match the source template's socket names before translating labels. IDs and conditions remain stable.
    const socket=([key,label]:string[],side:'in'|'out')=>{
      const found=label===undefined?undefined:sockets(key,side).find(p=>p.label===label);
      if(!template.items[key]||label!==undefined&&!found)throw new Error(template.id+': '+text);
      return found;
    };
    const out=socket(from,'out'),into=socket(to,'in');
    return normalizeEdge({id:'e_'+template.id+'_'+(i+1),source:id(from[0]),target:id(to[0]),...(out&&{source_port:out.id}),...(into&&{target_port:into.id}),...set});
  });
  // The first line into a node says which node it follows.
  for(const node of nodes){
    const lead=edges.find(e=>e.target===node.id&&nodes.some(n=>n.id===e.source&&n.group===node.group&&n.order<node.order));
    if(lead)node.parent=lead.source;
  }
  return {nodes,edges};
}

/** A template as a document, for previews and for new boards. */
export function templateDoc(template:Template,flow:Partial<FlowDoc['flow']>={},locale:AppLocale='ko'):FlowDoc{
  return {flow:{id:'template_'+template.id,title:tr(locale,template.title),layout:'LR',rev:0,created_at:'',updated_at:'',mode:'concept',brainstorm:true,arrange:'free',...flow},...templateItems(template,locale)};
}
