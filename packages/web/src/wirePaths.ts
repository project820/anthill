import {getTheme,resolveEdgeStyle,resolveNodeStyle,skinOf,type FlowDoc,type FlowEdge,type FlowNode,type Skin,type Theme} from '@aflow/core';
import {outlineInset} from './shapes.ts';
import {aim,headsOf} from './wireTip.ts';
import {planBranch,type Branch,type Used} from './branchCurve.ts';
import {FRAME_CLEAR,GROUP_HEAD,PORT_ROW,boxes,edgePort,foldedHead,headTitle,hasPortNames,isHidden,isInside,isNamed,measure,nodeIndex,portNames,portsOf} from './diagram.ts';

/** Sockets for lines that cross a frame without using one of its named ports. */
export const openPort={in:'any-in',out:'any-out'} as const;

/** A named output already describes its line. Show it without storing the text twice. */
export function wireCaption(doc:FlowDoc,edge:FlowEdge){
  if(edge.label||edge.when||edge.source_inner)return edge.label;
  const outputs=nodeIndex(doc).get(edge.source)?.outputs;
  const port=edge.source_port?outputs?.find(p=>p.id===edge.source_port):outputs?.length===1?outputs[0]:undefined;
  return isNamed(port)?port!.label:edge.label;
}

/** Where each port sits along the side of a group, measured from the group's corner. */
export function borderPlaces(doc:FlowDoc,node:FlowNode,sizes=measure(doc)){
  const lr=doc.flow.layout==='LR',{width,height}=sizes.get(node.id)!;
  const from=lr&&!node.collapsed?GROUP_HEAD:0,length=lr?height:width,middle=from+(length-from)/2;
  const nodes=nodeIndex(doc);
  function side(input:boolean){
    const list=(input?node.inputs:node.outputs)??[],at=new Map<string,number>();
    at.set(input?openPort.in:openPort.out,middle);
    if(!list.length){at.set(portsOf(node,input?'in':'out')[0].id,middle);return at;}
    if(node.collapsed){
      if(!portNames(node,input?'in':'out')){at.set(list[0].id,middle);return at;}
      list.forEach((p,i)=>at.set(p.id,lr?foldedHead(node)+i*PORT_ROW+PORT_ROW/2:length*(i+1)/(list.length+1)));
      return at;
    }
    // Level with the nodes inside that use the port, so inner lines run straight.
    const wish=list.map(p=>{
      const peers=doc.edges.flatMap(e=>{
        const end=e.source===node.id?'source':e.target===node.id?'target':undefined;
        if(!end)return [];
        const face=edgePort(doc,e,end);
        const peer=nodes.get(end==='source'?e.target:e.source);
        return face.inner&&face.id===p.id&&(end==='source')===input&&peer?.group===node.id?[peer]:[];
      });
      return peers.length?peers.reduce((v,n)=>v+(lr?n.y+sizes.get(n.id)!.height/2:n.x+sizes.get(n.id)!.width/2),0)/peers.length:undefined;
    });
    const step=lr?26:72,spread=(length-from)/(list.length+1);
    let last=from+(lr?14:36)-step;
    list.forEach((p,i)=>{
      const room=length-(lr?14:36)-(list.length-1-i)*step;
      last=Math.max(last+step,Math.min(room,wish[i]??from+spread*(i+1)));
      at.set(p.id,last);
    });
    return at;
  }
  return {inputs:side(true),outputs:side(false)};
}

/** Lines as shown while some groups are folded: they end at the folded card. Stored lines never change. */
export function foldedLines(doc:FlowDoc):FlowDoc{
  if(!doc.nodes.some(n=>n.kind==='group'&&n.collapsed))return doc;
  const nodes=nodeIndex(doc);
  const shown=(id:string)=>{
    let at=nodes.get(id),card=id;
    for(let i=0;at?.group&&i<64;i++){at=nodes.get(at.group);if(at?.collapsed)card=at.id;}
    return card;
  };
  // An inner line tells which named port a node inside speaks through.
  function portFor(edge:FlowEdge,end:'source'|'target',card:string){
    const out=end==='source',own=out?edge.source_port:edge.target_port;
    if(edge[end]===card)return own;
    const inner=doc.edges.find(e=>out?e.target===card&&e.source===edge.source&&edgePort(doc,e,'target').inner:
      e.source===card&&e.target===edge.target&&edgePort(doc,e,'source').inner);
    if(inner)return edgePort(doc,inner,out?'target':'source').id;
    return (out?nodes.get(card)!.outputs:nodes.get(card)!.inputs)?.length?openPort[out?'out':'in']:undefined;
  }
  const seen=new Set<string>(),edges:FlowEdge[]=[];
  for(const edge of doc.edges){
    const source=shown(edge.source),target=shown(edge.target);
    if(source===edge.source&&target===edge.target){edges.push(edge);continue;}
    if(source===target)continue;
    const next:FlowEdge={...edge,source,target,source_port:portFor(edge,'source',source),target_port:portFor(edge,'target',target),
      bend:undefined,
      source_inner:source===edge.source?edge.source_inner:undefined,target_inner:target===edge.target?edge.target_inner:undefined};
    // Several unnamed lines between the same two cards read as one.
    const key=JSON.stringify([source,next.source_port??'out',target,next.target_port??'in']);
    if(!edge.label&&!edge.when&&seen.has(key))continue;
    seen.add(key);edges.push(next);
  }
  return {...doc,edges};
}

/** How a line looks. A skin has a width of its own for lines that were not given one. */
export function lineLook(edge:FlowEdge,flow:FlowDoc['flow'],theme:Theme,skin?:Skin){
  const look=resolveEdgeStyle(edge,flow,theme),own=edge.style?.width??flow.edge_types?.find(t=>t.id===edge.type)?.style.width;
  return skin?.line&&own===undefined?{...look,width:skin.line}:look;
}

/** How every line runs. Short lines choose first, so long ones make way for them. */
export function wirePaths(doc:FlowDoc,only?:(edge:FlowEdge)=>boolean){
  const result=new Map<string,Branch>();
  if(doc.nodes.length>500||doc.edges.length>640)return result;
  const lr=doc.flow.layout==='LR',index=nodeIndex(doc),sizes=measure(doc),rects=boxes(doc,sizes);
  const visible=doc.nodes.filter(n=>!isHidden(doc,n)),top=visible.filter(n=>!n.group);
  if(top.length>160)return result;
  const places=new Map<string,ReturnType<typeof borderPlaces>>();
  const placesOf=(n:FlowNode)=>places.get(n.id)??places.set(n.id,borderPlaces(doc,n,sizes)).get(n.id)!;
  function socket(edge:FlowEdge,node:FlowNode,output:boolean){
    const b=rects.get(node.id)!,port=edgePort(doc,edge,output?'source':'target');
    const out=output!==port.inner,ports=portsOf(node,out?'out':'in'),i=Math.max(0,ports.findIndex(p=>p.id===port.id));
    const labels=lr&&node.kind!=='group'&&hasPortNames(node);
    const across=node.kind==='group'?(out?placesOf(node).outputs:placesOf(node).inputs).get(port.id)??(lr?b.height:b.width)/2:
      labels?40+(i+.5)*PORT_ROW:(lr?b.height:b.width)*(i+1)/(ports.length+1);
    const depth=lr?b.width:b.height;
    // The inner side of an unnamed socket is the socket on the frame itself.
    const inwards=!port.inner||!portNames(node,out?'out':'in')?0:output?(lr?21:GROUP_HEAD+21):21;
    const along=port.inner===output?inwards:depth-inwards,at=along+(output?7:-7)+inset(node,output,across,b)*(output?-1:1);
    return lr?{x:b.x+at,y:b.y+across}:{x:b.x+across,y:b.y+at};
  }
  const theme=getTheme(doc.flow.theme),skin=skinOf(doc.flow.canvas),skinned=!!skin;
  /** Sockets sit on the drawn outline, which slants inwards on some shapes. */
  const inset=(node:FlowNode,output:boolean,across:number,b:{width:number;height:number})=>skinned||node.kind==='group'||node.kind==='gate'?0:
    outlineInset(resolveNodeStyle(node,theme).shape,lr?output?'right':'left':output?'bottom':'top',across,b.width,b.height);
  const pairs=new Map<string,number>(),used:Used[]=[],held:{line:Used;before:(edge:FlowEdge)=>boolean}[]=[];
  const place=new Map(doc.edges.map((e,i)=>[e.id,i]));
  const reach=(e:FlowEdge)=>{const a=rects.get(e.source),b=rects.get(e.target);return a&&b?Math.abs(a.x-b.x)+Math.abs(a.y-b.y):0;};
  // Lines the user pulled come first, then short ones.
  for(const edge of [...doc.edges].sort((a,b)=>Number(!!b.bend?.mid)-Number(!!a.bend?.mid)||reach(a)-reach(b))){
    const a=index.get(edge.source),b=index.get(edge.target);
    if(!a||!b||isHidden(doc,a)||isHidden(doc,b)||only&&!only(edge))continue;
    const start=socket(edge,a,true),end=socket(edge,b,false),key=JSON.stringify([start,end]);
    const parallel=pairs.get(key)??0;
    pairs.set(key,parallel+1);
    const obstacles=(a.group||b.group?visible:top).filter(n=>{
      if(n.kind==='group'&&(isInside(doc,a.id,n.id)||isInside(doc,b.id,n.id)))return false;
      if(n.id===a.id&&edgePort(doc,edge,'source').inner||n.id===b.id&&edgePort(doc,edge,'target').inner)return false;
      return !n.group||n.group===a.group||n.group===b.group;
    }).map(n=>rects.get(n.id)!);
    // A line that enters a group from outside, or leaves one, runs beside its title.
    for(const [inner,outer] of [[a,b],[b,a]])for(let g=inner.group?index.get(inner.group):undefined,d=0;g&&d<64;g=g.group?index.get(g.group):undefined,d++)
      if(g.id!==outer.id&&!isInside(doc,outer.id,g.id))obstacles.push(headTitle(g,rects.get(g.id)!));
    // Inside a group a line keeps clear of the frame and the title. One the user pulled goes where it was pulled.
    const floor=a.group===b.group?a.group:b.group===a.id?a.id:a.group===b.id?b.id:undefined;
    if(floor&&!edge.bend?.mid){
      const {x,y,width,height}=rects.get(floor)!,far=2000;
      if(lr)obstacles.push({x,width,y:y-far,height:far+GROUP_HEAD+FRAME_CLEAR},{x,width,y:y+height-FRAME_CLEAR,height:far});
      else obstacles.push({y,height,x:x-far,width:far+FRAME_CLEAR},{y,height,x:x+width-FRAME_CLEAR,width:far});
    }
    const bend=edge.bend?.mid?edge.bend:undefined,first=held.filter(h=>h.before(edge)).map(h=>h.line);
    const heads=headsOf(lineLook(edge,doc.flow,theme,skin)),aimed=(line:Branch):Branch=>({...line,...aim(line.d,...heads)});
    result.set(edge.id,{...aimed(planBranch(start,end,lr,obstacles,used,parallel,bend)),
      again:bend=>aimed(planBranch(start,end,lr,obstacles,[...first],parallel,bend))});
    // A line that is pulled now joins the pulled ones in order of length. Its preview has to see the same ones.
    if(bend)held.push({line:used.at(-1)!,before:e=>reach(edge)<reach(e)||reach(edge)===reach(e)&&place.get(edge.id)!<place.get(e.id)!});
  }
  return result;
}
