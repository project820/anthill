import type {BrainGraph,MappedPart} from './brainstorm.ts';
import type {LayoutDir} from './types.ts';

export type Pair=[number,number];
export function rounded(points:Pair[],radius=14){
  let d='M'+points[0].join(',');
  for(let i=1;i<points.length-1;i++){
    const [x,y]=points[i];
    const end=([a,b]:Pair)=>[x+Math.sign(a-x)*Math.min(radius,Math.abs(a-x)/2),y+Math.sign(b-y)*Math.min(radius,Math.abs(b-y)/2)];
    d+=' L'+end(points[i-1]).join(',')+' Q'+x+','+y+' '+end(points[i+1]).join(',');
  }
  return d+' L'+points.at(-1)!.join(',');
}

// Prefer the source order only to break cycles. A reversed index by itself
// is still a forward dependency when it does not close a path.
function graphRanks({steps,links}:BrainGraph){
  const parents=steps.map(()=>new Set<number>());
  function reaches(from:number,to:number){
    const seen=new Set([to]);
    for(const i of seen)for(const j of parents[i])seen.add(j);
    return seen.has(from);
  }
  const ordered=links.slice().sort((a,b)=>Number(a.from>=a.to)-Number(b.from>=b.to));
  for(const {from,to} of ordered)if(!reaches(to,from))parents[to].add(from);
  // Collapse independent siblings for ranking only. A shortcut to a later
  // join must never pull that join into the same row as its prerequisites.
  const groups=steps.map((_,i)=>i);
  const children=steps.map((_,i)=>groups.filter(j=>parents[j].has(i)));
  for(const siblings of children)for(const i of siblings)for(const j of siblings){
    const x=groups[i],y=groups[j];
    if(x===y||reaches(x,y)||reaches(y,x))continue;
    for(const p of parents[y])parents[x].add(p);
    for(const set of parents)if(set.delete(y))set.add(x);
    groups.forEach((g,k)=>{if(g===y)groups[k]=x;});
  }
  const ranks:number[]=[];
  function rank(i:number):number{
    return ranks[i]??=Math.max(0,...Array.from(parents[i],j=>rank(j)+1));
  }
  return groups.map(rank);
}

type Slot={v:number;prev:Slot[];next:Slot[]};
// Each gap has one band of labels. Give every crossing (including a wire
// without a label) a separate lane, near its branch or merge endpoint.
function separate(lanes:{v:number}[],pitch:number){
  lanes.sort((a,b)=>a.v-b.v);
  for(let i=1;i<lanes.length;i++){
    let start=i;
    while(start>0&&lanes[start].v-lanes[start-1].v<pitch){
      const shift=(pitch-lanes[start].v+lanes[start-1].v)/(i-start+2);
      lanes[start-1].v-=shift*(i-start+1);
      for(let j=start;j<=i;j++)lanes[j].v+=shift;
      start--;
    }
  }
}

type PortMap={inputs:Map<number,number>;outputs:Map<number,number>};
type Lane={v:number;src:number;dst:number;out:number;into:number};

// Reserve the nearest regular slot for each pinned port. Unpinned links
// take the remaining slots in the order their lanes appear on screen.
function distributePorts(indices:number[],span:number,ports?:Map<number,number>){
  const free=indices.map((_,i)=>span*(i+1)/(indices.length+1));
  const assigned=new Map<number,number>();
  for(const i of indices){
    const value=ports?.get(i);
    if(value===undefined||!Number.isFinite(value)||value<0||value>span)continue;
    assigned.set(i,value);
    const closest=free.reduce((best,p)=>Math.abs(value-p)<Math.abs(value-best)?p:best);
    free.splice(free.indexOf(closest),1);
  }
  for(const i of indices)if(!assigned.has(i))assigned.set(i,free.shift()!);
  return assigned;
}

// Only bends with overlapping cross-axis spans need separate tracks.
// Turn outer branches first, leaving the inner ones closer to the labels.
function bendSpace(lanes:Lane[],outgoing:boolean){
  const port=outgoing?'src':'dst',track=outgoing?'out':'into';
  const tracks:Lane[][]=[];
  const bends=lanes.filter(l=>l[port]!==l.v);
  const order=(l:Lane)=>l.v<l[port]?l.v:-l.v;
  for(const lane of bends.sort((a,b)=>order(a)-order(b))){
    const low=Math.min(lane[port],lane.v),high=Math.max(lane[port],lane.v);
    // Keep each bend after every conflicting outer bend. Reusing the
    // first free track can reverse two adjacent wires in a long fan.
    const level=1+tracks.findLastIndex(row=>row.some(l=>
      Math.max(l[port],l.v)+6>low&&Math.min(l[port],l.v)<high+6));
    (tracks[level]??=[]).push(lane);
    lane[track]=level*18;
  }
  return Math.max(0,tracks.length-1)*18;
}

export function graphLayout(graph:BrainGraph,dir:LayoutDir,parts:MappedPart[]=[],simple=false,
  sizes?:Array<{w:number;h:number;ports?:PortMap}>,overview=false,compact=false){
  const extra=Math.max(0,...issueOwners(graph,parts).map(row=>row.length-1));
  const longest=Math.max(...graph.steps.map(s=>Array.from(s.title).length));
  const w=longest>22?274:186;
  const tb=dir==='TB',h=(simple?81:112)+extra*26+(longest>30?22:0);
  // u follows the flow, v runs across it. Transpose only at the SVG boundary.
  const labelled=graph.links.some(l=>l.label.trim());
  const labelWidth=compact?Math.min(112,Math.max(38,...graph.links.map(l=>Array.from(l.label).length*11+16))):104;
  const [labelA,labelB]=overview?[6,8]:compact?!labelled?[16,22]:tb?[32,labelWidth]:[labelWidth,32]:tb?[56,104]:[104,56];
  const boxes=graph.steps.map((_,i)=>sizes?.[i]??{w,h});
  const depth=boxes.map(box=>tb?box.h:box.w);
  const breadth=boxes.map(box=>tb?box.w:box.h);
  type RowSlot=Slot & {breadth:number};
  const ranks=graphRanks(graph);
  const rows=Array.from({length:Math.max(0,...ranks)+1},()=>({
    depth:labelA,slots:[] as RowSlot[],lanes:[] as Lane[],before:0,after:0,u:0,band:0,into:0,
  }));
  function slot(rank:number,span=sizes?labelB:(tb?w:h)):RowSlot{
    const cell:RowSlot={v:0,prev:[],next:[],breadth:span};
    rows[rank].slots.push(cell);
    return cell;
  }
  const cells=ranks.map((rank,i)=>{
    rows[rank].depth=Math.max(rows[rank].depth,depth[i]);
    return slot(rank,breadth[i]);
  });
  // Tie-break siblings by the actual socket order, not insertion order.
  const laneWidths=new Map<Lane,number>();
  const arrivals=new Map<Slot,Array<()=>number>>();
  const departures=new Map<Slot,Array<()=>number>>();
  let returns=0;
  const routes=graph.links.map(({from,to},link)=>{
    const first=ranks[from],last=ranks[to];
    if(last<=first)return {from,to,rail:returns++,exit:++rows[first].after,entry:++rows[last].before};
    // Reserve a clear column through each intervening row of a shorter branch.
    const chain=[cells[from]];
    for(let r=first+1;r<last;r++)chain.push(slot(r));
    chain.push(cells[to]);
    const hops=chain.slice(1).map((end,i)=>{
      const start=chain[i],row=rows[first+i],lane={v:0,src:0,dst:0,out:0,into:0};
      start.next.push(end);end.prev.push(start);row.lanes.push(lane);
      if(compact){
        if(!i)laneWidths.set(lane,Math.min(labelWidth,Array.from(graph.links[link].label).length*11+16));
        const out=i===0?sizes?.[from]?.ports?.outputs.get(link):undefined;
        const into=end===cells[to]?sizes?.[to]?.ports?.inputs.get(link):undefined;
        // Order siblings by the sockets at their common parent. The far
        // end may be an expanded module with an off-centre input.
        const origin=out===undefined?0:out-breadth[from]/2;
        const destination=into===undefined?0:into-breadth[to]/2;
        if(!arrivals.has(end))arrivals.set(end,[]);
        if(!departures.has(start))departures.set(start,[]);
        arrivals.get(end)!.push(()=>start.v+origin);
        departures.get(start)!.push(()=>end.v+destination);
      }
      return {start,end,row,lane};
    });
    return {from,to,hops};
  });

  const spacing=overview?16:compact?24:32,pad=18,clearance=overview?(tb?12:19):compact?24:sizes?36:16;
  let length=pad,extent=0;
  function orderRow(row:typeof rows[number],reverse=false){
    for(const cell of row.slots){
      const links=(reverse?departures:arrivals).get(cell);
      if(links?.length)cell.v=links.reduce((sum,read)=>sum+read(),0)/links.length;
      else if(!compact&&cell.prev.length)cell.v=cell.prev.reduce((sum,p)=>sum+p.v,0)/cell.prev.length;
    }
    row.slots.sort((x,y)=>x.v-y.v);
    // Center the full row, keeping the same gutter on either side of an expanded step.
    const span=row.slots.reduce((sum,cell)=>sum+cell.breadth+spacing,-spacing);
    let left=-span/2;
    for(const cell of row.slots){
      cell.v=left+cell.breadth/2;
      left+=cell.breadth+spacing;
    }
    extent=Math.max(extent,span/2);
  }
  for(const row of rows)orderRow(row);
  // A reverse pass also untangles branches entering a multi-input join.
  if(compact){
    for(let i=rows.length-2;i>=0;i--)orderRow(rows[i],true);
    for(let i=1;i<rows.length;i++)orderRow(rows[i]);
  }
  for(const {hops} of routes)if(hops)for(const {start,end,lane} of hops){
    lane.v=start.next.length>1?end.v:end.prev.length>1?start.v:(start.v+end.v)/2;
  }
  for(const {lanes} of rows){
    separate(lanes,labelB+12);
    for(const lane of lanes)extent=Math.max(extent,Math.abs(lane.v)+labelB/2);
  }
  const railPitch=labelB+20;
  const railAt=(rail:number)=>(rail%2?-1:1)*(extent+(Math.floor(rail/2)+.5)*railPitch);
  function anchors(input:boolean){
    const values:number[]=[];
    const groups=cells.map(()=>[] as number[]);
    routes.forEach(({from,to},i)=>groups[input?to:from].push(i));
    function order(i:number){
      const route=routes[i];
      return route.hops?route.hops.at(input?-1:0)!.lane.v:railAt(route.rail);
    }
    groups.forEach((indices,id)=>{
      indices.sort((i,j)=>order(i)-order(j));
      const ports=sizes?.[id]?.ports;
      const offsets=distributePorts(indices,breadth[id],input?ports?.inputs:ports?.outputs);
      for(const [i,offset] of offsets)values[i]=cells[id].v-breadth[id]/2+offset;
    });
    return values;
  }
  const sources=anchors(false),targets=anchors(true);
  routes.forEach(({hops,from,to},i)=>{
    if(hops)for(const {lane,start,end} of hops){
      lane.src=start===cells[from]?sources[i]:start.v;
      lane.dst=end===cells[to]?targets[i]:end.v;
    }
  });
  for(const row of rows){
    length+=row.before*18;
    row.u=length+row.depth/2;
    length+=row.depth+row.after*18;
    if(row===rows.at(-1))break;
    // Spline routing shares the gap. Only labels in this gap need space.
    const out=bendSpace(row.lanes,true),into=bendSpace(row.lanes,false);
    const gap=compact&&labelled&&!tb?Math.max(38,...row.lanes.map(l=>laneWidths.get(l)??0)):labelA;
    row.band=length+clearance+(compact?Math.min(16,out):out);
    row.into=row.band+gap+clearance+(compact?Math.min(16,into):into);
    length=row.into;
  }
  const center=pad+extent+Math.floor(returns/2)*railPitch;
  const xy=(u:number,v:number):Pair=>tb?[center+v,u]:[u,center+v];
  const nodes=cells.map(({v},i)=>{
    const [x,y]=xy(rows[ranks[i]].u,v);
    return {x,y,w:boxes[i].w,h:boxes[i].h};
  });
  const paths=routes.map((route,i)=>{
    const {from,to,hops}=route;
    const first=rows[ranks[from]],last=rows[ranks[to]];
    // Bends clear the entire row, but each wire starts and ends on its own box.
    const source=first.u+depth[from]/2,target=last.u-depth[to]/2;
    const points:Pair[]=[],waypoints:Pair[]=[];
    function add(u:number,v:number){
      const p=xy(u,v);waypoints.push(p);
      const q=points.at(-1),r=points.at(-2);
      if(q&&p[0]===q[0]&&p[1]===q[1])return;
      if(q&&r&&((p[0]===q[0]&&q[0]===r[0])||(p[1]===q[1]&&q[1]===r[1])))points.pop();
      points.push(p);
    }
    let label:Pair;
    add(source,sources[i]);
    if(hops){
      label=xy(first.band+labelA/2,hops[0].lane.v);
      for(const {lane,row} of hops){
        const out=row.u+row.depth/2+row.after*18+clearance-4+lane.out;
        const into=row.into-clearance+4-lane.into;
        add(out,lane.src);add(out,lane.v);add(into,lane.v);add(into,lane.dst);
      }
    }else{
      const {rail,exit,entry}=route;
      const v=railAt(rail);
      const out=first.u+first.depth/2+18*exit,into=last.u-last.depth/2-18*entry;
      add(out,sources[i]);add(out,v);
      add(into,v);add(into,targets[i]);
      // Rail crossings are confined to gaps, so anchor labels beside a row.
      label=xy(rows[Math.floor((ranks[from]+ranks[to])/2)].u,v);
    }
    add(target,targets[i]);
    const [x,y]=points[0],[ex,ey]=points.at(-1)!;
    return {x:label[0],y:label[1],direct:hops?.length===1,points,waypoints,d:rounded(points,sizes?24:14),start:{x,y},end:{x:ex,y:ey}};
  });
  const [width,height]=xy(length+pad,extent+Math.ceil(returns/2)*railPitch+pad);
  return {nodes,paths,width,height};
}

// An issue may relate to several steps. Assign the narrowest ones first so each
// decision has a single stable home, including after it has been acknowledged.
export function issueOwners(graph:BrainGraph,parts:MappedPart[]){
  const slots=graph.steps.map(()=>[] as MappedPart[]);
  const candidates=parts.flatMap((part,index)=>part.mark==='none'?[]:[{
    part,options:graph.steps.flatMap((s,i)=>s.parts.includes(index)?[i]:[]),
  }]).sort((a,b)=>a.options.length-b.options.length);
  for(const {part,options} of candidates){
    options.sort((a,b)=>slots[a].length-slots[b].length||graph.steps[a].parts.length-graph.steps[b].parts.length);
    if(options.length)slots[options[0]].push(part);
  }
  return slots;
}
