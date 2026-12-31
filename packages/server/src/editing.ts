import { requestFrom } from './talk.ts';
import { attribution, checkEditorOps, isLocalDiscussion } from './room-access.ts';
import { BoardLinks, checkLinks } from './board-links.ts';
import { startConcept } from './starters.ts';
import { requestLocale } from './language.ts';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CARD_RATIOS, IMAGE_ENGINES, MAKE_KINDS, WORK_KINDS, publicCanvasOps, moduleNode, changesExecution, relations, AGENT_NAMES, EDGE_PATTERNS, FLOW_ARRANGES, FLOW_MODES, NODE_KINDS, NODE_SHAPES, applyOps, lint, newId, normalizeEdge, normalizeNode, isWork, OpError, tr, validate,
  type FlowDoc, type FlowEdge, type FlowMode, type FlowNode, type JsonSchema, type Op, type ServerMsg,
  type Thread, type ThreadAnchor } from '@aflow/core';
import { ApiError, errorMessage, integer, object, optionalText, text } from './errors.ts';
import type { EditEffect, Store } from './store.ts';
import type { AgentName, AppLocale } from '@aflow/core';

type Broadcast = (id: string, message: ServerMsg) => void;

export function opsFrom(value: unknown): Op[] {
  if (!Array.isArray(value)) throw new ApiError(400, 'ops는 배열이어야 합니다.');
  for (const raw of value) {
    const op = object(raw, '연산');
    switch (op.op) {
      case 'node.add':
        text(object(op.node, 'node').id, 'node.id');
        break;
      case 'edge.add': {
        const edge = object(op.edge, 'edge');
        for (const field of ['id', 'source', 'target']) text(edge[field], 'edge.' + field);
        break;
      }
      case 'node.delete':
      case 'edge.delete':
        text(op.id, 'id');
        break;
      case 'node.update':
      case 'edge.update':
        text(op.id, 'id');
        object(op.set, 'set');
        break;
      case 'flow.update':
        object(op.set, 'set');
        break;
      default:
        throw new ApiError(400, '지원하지 않는 편집 연산입니다.');
    }
  }
  return value as Op[];
}

export function selectOps(ops: Op[], indexes: unknown): Op[] {
  if (indexes === undefined) return ops;
  if (!Array.isArray(indexes)) throw new ApiError(400, 'op_indexes는 배열이어야 합니다.');
  const selected = indexes.map((index) => integer(index, 'op_indexes'));
  const keep = new Set(selected);
  if (selected.some((index) => index < 0 || index >= ops.length) || keep.size !== selected.length) {
    throw new ApiError(400, 'op_indexes는 범위 안의 서로 다른 인덱스여야 합니다.');
  }
  return ops.filter((_, index) => keep.has(index));
}

const stringValue: JsonSchema = { type: 'string' };
const stringArray: JsonSchema = { type: 'array', items: stringValue };
const numberValue: JsonSchema = { type: 'number' };
const booleanValue: JsonSchema = { type: 'boolean' };
const nodeStyle: JsonSchema = {
  type: 'object',
  properties: {
    shape: { enum: NODE_SHAPES }, fill: stringValue, border: stringValue, border_width: numberValue,
    text: stringValue, font_size: numberValue, bold: booleanValue, italic: booleanValue,
    underline: booleanValue, strike: booleanValue, align: { enum: ['left', 'center', 'right'] },
    shadow: { enum: ['none', 'float', 'lift'] }, width: { type: ['string', 'number'] },
  },
};
const edgeStyle: JsonSchema = {
  type: 'object',
  properties: { color: stringValue, width: numberValue, pattern: { enum: EDGE_PATTERNS }, arrow: { enum: ['end', 'start', 'both', 'none'] } },
};
const ports: JsonSchema = {
  type: 'array',
  items: {
    type: 'object', required: ['id', 'label'],
    properties: { id: stringValue, label: stringValue, description: stringValue, when: stringValue, required: booleanValue, labelLiteral: booleanValue, outcomeLabel: booleanValue, assignee:stringValue, candidate:stringValue, reference:stringValue },
  },
};
const flowSettings: JsonSchema = {
  type: 'object',
  properties: {
    brainstorm: booleanValue, boardMaps:stringArray,
    theme: stringValue, goal: { type: ['string', 'null'] },
    arrange: { enum: FLOW_ARRANGES },
    mode: { enum: FLOW_MODES },
    canvas: { type: 'object', properties: { color: stringValue, grid: { enum: ['none', 'dots', 'lines'] }, wires: { enum: ['auto', 'blend', 'theme'] }, skin: stringValue } },
    presets: { type: ['array', 'null'], items: { type: 'object', required: ['id', 'name', 'values'], properties: { id: stringValue, name: stringValue, values: { type: 'object' } } } },
    styles: {
      type: 'array',
      items: {
        type: 'object', required: ['id', 'name', 'target'],
        properties: {
          id: stringValue, name: stringValue, target: { enum: ['node', 'edge'] },
          pinned: booleanValue, node: nodeStyle, edge: edgeStyle,
        },
      },
    },
    edge_types: {
      type: 'array',
      items: {
        type: 'object', required: ['id', 'name', 'description', 'style', 'exec'],
        properties: { id: stringValue, name: stringValue, description: stringValue, style: edgeStyle, exec: booleanValue },
      },
    },
  },
};
const linkSchema: JsonSchema = { type: 'object', required: ['flow'], properties: { flow: stringValue } };
const savedConditions: JsonSchema = {
  type: 'array', items: { type: 'object', required: ['id', 'when'], properties: { id: stringValue, when: stringValue } },
};
const nodeSchema: JsonSchema = {
  type: 'object',
  properties: {
    displayTitle:stringValue,answer:stringValue,
    files:{type:'array',items:{type:'object',required:['id','name','size','reads'],properties:{id:stringValue,name:stringValue,type:stringValue,size:numberValue,reads:stringValue,note:stringValue}}},
    control:{type:'object',required:['kind'],properties:{kind:{enum:['pick','scale','file','text']},options:{type:'array',items:{type:'object',required:['name'],properties:{name:stringValue,text:stringValue}}},picked:{type:'array',items:{type:'integer'}},many:booleanValue,each:booleanValue,min:numberValue,max:numberValue,step:numberValue,value:numberValue,unit:stringValue,levels:{type:'array',items:{type:'object',required:['from','text'],properties:{from:numberValue,text:stringValue}}},optional:booleanValue,locked:booleanValue}},role:stringValue,titleLiteral:booleanValue,roleLiteral:booleanValue, basis:stringArray,
    stageRef:{type:'object',required:['map','step'],properties:{map:stringValue,step:{type:'integer'},topic:stringValue}},
    room: { type: 'array', items: { type: 'object', required: ['id', 'x', 'y'], properties: { id: stringValue, x: numberValue, y: numberValue } } },
    id: stringValue, kind: { enum: NODE_KINDS }, title: stringValue, body: stringValue,
    parent: { type: ['string', 'null'] }, order: { type: 'number' },
    x: { type: 'number' }, y: { type: 'number' }, pinned: { type: 'boolean' }, fixed: booleanValue, color: stringValue,
    style: nodeStyle, inputs: ports, outputs: ports, gate: stringValue,
    group: { type: ['string', 'null'] }, link: linkSchema, collapsed: booleanValue, w: numberValue, h: numberValue,
    // Kept so that undo and copies of older boards go through.
    agent: { enum: [...AGENT_NAMES, 'antigravity'] }, model: stringValue, effort: stringValue, skills: stringArray,
    each: booleanValue,
    makes: { type: 'object', required: ['kind'], properties: { kind: { enum: [...MAKE_KINDS, ...WORK_KINDS] }, style: stringValue, ratio: { enum: [...CARD_RATIOS] }, engine: { enum: [...IMAGE_ENGINES] } } },
    promptResult: { type: 'object', required: ['source','title'], properties: { source:stringValue, title:stringValue } },
    part: { type: 'object', required: ['at', 'lead'], properties: { at: numberValue, lead: stringValue, tail: stringValue, end: numberValue, json: { enum: ['string', 'loose', 'value'] }, off: booleanValue, alts: stringArray, by: { enum: ['model'] }, fills: stringValue, marks: stringArray } },
    tools_allow: stringArray, tools_deny: stringArray,
    retry_max: { type: 'integer' }, timeout_s: { type: 'number' },
    run: stringArray, effects: { enum: ['none', 'external'] }, rule: stringValue, outcomes: stringArray,
    savedOutputConditions: { type: 'object', properties: { approval: savedConditions, decision: savedConditions } },
    join: { enum: ['any', 'all'] }, max_visits: { type: 'integer' }, show: stringArray,
  },
};
const edgeSchema: JsonSchema = {
  type: 'object',
  properties: {
    source_inner:booleanValue,target_inner:booleanValue,labelLiteral:booleanValue,
    bend:{type:'object',required:['x','y'],properties:{x:numberValue,y:numberValue,mid:booleanValue}},
    branchRef:{type:'object',required:['map','step','link'],properties:{map:stringValue,step:{type:'integer'},link:{type:'integer'}}},
    splice:{type:'object',required:['edge','target'],properties:{edge:stringValue,target:stringValue,port:stringValue}},
    id: stringValue, source: stringValue, target: stringValue, label: stringValue, when: stringValue,
    relation: {enum:[...relations]}, source_port: stringValue, target_port: stringValue, style: edgeStyle, type: stringValue, description: stringValue,
  },
};

function checkShape(schema: JsonSchema, value: unknown, path: string, locale?: AppLocale) {
  const issues = validate(schema, value, path, locale);
  if (issues.length) throw new Error(issues.join('; '));
}

function checkOutputSchema(value: unknown, path: string, locale?: AppLocale) {
  if (!locale) object(value, path);
  checkShape({
    type: 'object',
    properties: {
      required: stringArray, enum: { type: 'array' }, properties: { type: 'object' }, description: stringValue,
    },
  }, value, path, locale);
  const schema = value as JsonSchema;
  if (schema.type !== undefined) {
    const names = Array.isArray(schema.type) ? schema.type : [schema.type];
    checkShape(stringArray, names, path + '.type', locale);
  }
  if (schema.properties !== undefined) {
    for (const [key, child] of Object.entries(schema.properties)) {
      checkOutputSchema(child, path + '.properties.' + key, locale);
    }
  }
  if (schema.items !== undefined) checkOutputSchema(schema.items, path + '.items', locale);
}

export function previewOps(doc: FlowDoc, ops: Op[], errorStatus = 400, locale?: AppLocale) {
  try {
    for (const op of ops) {
      const link = op.op === 'node.add' ? op.node.link : op.op === 'node.update' ? op.set.link : undefined;
      if (link === undefined || link === null && op.op === 'node.update') continue;
      checkShape(linkSchema, link, 'link', locale);
      if (Object.keys(link!).some(key => key !== 'flow')) throw new Error(tr(locale ?? 'ko', '보드 링크에는 원본 보드 ID만 넣을 수 있습니다.'));
    }
    const edited = applyOps(doc, ops);
    for (const node of edited.nodes) {
      const path = 'node.' + node.id;
      checkShape(nodeSchema, node, path, locale);
      if (node.output_schema !== undefined) checkOutputSchema(node.output_schema, path + '.output_schema', locale);
      for (const side of ['inputs', 'outputs'] as const) {
        for (const [index, port] of (node[side] ?? []).entries()) {
          if (port.schema !== undefined) checkOutputSchema(port.schema, `${path}.${side}[${index}].schema`, locale);
        }
      }
      for (const field of ['retry_max', 'timeout_s', 'max_visits'] as const) {
        const value = node[field];
        if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
          throw new Error(tr(locale ?? 'ko', '{0}: 0보다 큰 값이어야 합니다.', path + '.' + field));
        }
      }
    }
    for (const edge of edited.edges) checkShape(edgeSchema, edge, 'edge.' + edge.id, locale);
    if (doc.flow.mode === 'concept' && edited.flow.mode !== 'concept' &&
        (doc.flow.boardMaps?.length || doc.nodes.some(n => n.stageRef) || doc.edges.some(e => e.branchRef))) {
      throw new Error(tr(locale ?? 'ko', '원문 연결이 있는 보드는 예전 형식으로 되돌릴 수 없습니다.'));
    }
    checkShape(flowSettings, edited.flow, 'flow', locale);
    if (edited.flow.layout !== 'LR' && edited.flow.layout !== 'TB') throw new Error(tr(locale ?? 'ko', 'layout은 LR 또는 TB여야 합니다.'));
    return edited;
  } catch (error) {
    throw new ApiError(errorStatus, locale && error instanceof OpError ? error.messageFor(locale) : errorMessage(error), {}, { cause: error });
  }
}

function opEffects(ops: Op[]): EditEffect[] {
  return ops.map((op) => {
    switch (op.op) {
      case 'flow.update': return { kind: 'flow', id: '', fields: Object.keys(op.set) };
      case 'node.add': return { kind: 'node', id: op.node.id, fields: null };
      case 'edge.add': return { kind: 'edge', id: op.edge.id, fields: null };
      case 'node.delete': return { kind: 'node', id: op.id, fields: null };
      case 'edge.delete': return { kind: 'edge', id: op.id, fields: null };
      case 'node.update': return { kind: 'node', id: op.id, fields: Object.keys(op.set) };
      case 'edge.update': return { kind: 'edge', id: op.id, fields: Object.keys(op.set) };
    }
  });
}

export function undoIdentity(item: FlowNode | FlowEdge) {
  const fields = 'kind' in item
    ? [item.kind, item.title, item.body, item.parent, item.group ?? null]
    : [item.source, item.target, item.label, item.source_port, item.target_port, item.when, item.relation];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

// Node deletion and group conversion can write fields or remove edges absent from the submitted ops.
function changeEffects<T extends FlowNode | FlowEdge>(kind: 'node' | 'edge', before: T[], after: T[], keepIdentity: boolean): EditEffect[] {
  const byId = new Map(after.map((item) => [item.id, item]));
  return before.flatMap((item): EditEffect[] => {
    const next = byId.get(item.id);
    if (!next) return [{ kind, id: item.id, fields: null, ...(keepIdentity && { removedIdentity: undoIdentity(item) }) }];
    const fields = [...new Set([...Object.keys(item), ...Object.keys(next)])].filter((key) =>
      !isDeepStrictEqual(item[key as keyof T], next[key as keyof T]));
    return fields.length ? [{ kind, id: item.id, fields }] : [];
  });
}

function overlap(a: EditEffect, b: EditEffect) {
  if (a.kind !== b.kind || a.id !== b.id) return false;
  const { fields } = b;
  return a.fields === null || fields === null || a.fields.some((field) => fields.includes(field));
}

export class Editing {
  constructor(private readonly store: Store, private readonly now: () => number, private readonly broadcast: Broadcast,
    private readonly links?: BoardLinks, private readonly restrictedBoards = () => new Set<string>(),
  ) {}

  private time() { return new Date(this.now()).toISOString(); }

  doc(id: string) {
    const doc = this.store.doc(id);
    if (!doc) throw new ApiError(404, '플로우를 찾을 수 없습니다.');
    return doc;
  }

  create(title: string, mode: FlowMode = 'agentic', starter?:unknown, worker?:AgentName, locale:AppLocale=requestLocale()): FlowDoc {
    const doc = this.newDocument(title,mode,starter,worker,locale);
    this.store.transaction(() => this.store.saveDoc(doc));
    return doc;
  }

  newDocument(title: string, mode: FlowMode = 'agentic', starter?:unknown, worker?:AgentName, locale:AppLocale=requestLocale()): FlowDoc {
    const ts = this.time();
    const doc: FlowDoc = {
      flow: { id: newId('f'), title, mode, layout: 'LR', rev: 0, created_at: ts, updated_at: ts, canvas: { skin: 'colony' }, ...(mode === 'concept' && { brainstorm: true }) },
      nodes: [], edges: [],
    };
    if (starter !== undefined) {
      const started = startConcept(doc,starter,worker,locale);
      checkLinks(this.store, started, undefined, this.restrictedBoards());
      return started;
    }
    if (mode === 'concept') {
      doc.nodes.push(normalizeNode({ id: newId('n'), kind: 'draft', title: tr(locale, '주제') }));
    } else {
      const start = normalizeNode({ id: newId('n'), kind: 'start', title: tr(locale, '시작') });
      const end = normalizeNode({ id: newId('n'), kind: 'end', title: tr(locale, '끝'), parent: start.id, x: 220 });
      doc.nodes.push(start, end);
      doc.edges.push(normalizeEdge({ id: newId('e'), source: start.id, target: end.id }));
    }
    return doc;
  }

  /** 호출자가 트랜잭션을 열고 커밋 뒤에 편집 결과를 방송한다. */
  applyAndSave(id: string, ops: Op[], actor: string, ts: string,
    { baseRev, errorStatus = 400, rejectConflict = false, movable = false, editor=false }: {editor?:boolean; baseRev?: number; errorStatus?: number; rejectConflict?: boolean; /** The places were worked out again on the board of now and are the same. */ movable?: boolean } = {},
  ) {
    const before = this.doc(id);
    if(editor){
      checkEditorOps(ops,before,this.store,()=>!!this.links?.run(before,this.restrictedBoards()).nodes.some(isWork));
      if(baseRev!==before.flow.rev)throw new ApiError(409,'보드가 변경됐습니다. 최신 내용을 확인한 뒤 다시 시도하세요.');
    }
    if (baseRev !== undefined && (baseRev < -1 || baseRev > before.flow.rev)) {
      throw new ApiError(409, '보드 판본이 맞지 않습니다. 최신 내용을 확인하세요.');
    }
    const modeChange = before.flow.mode === 'concept' && ops.some(op =>
      op.op === 'flow.update' && op.set.mode !== undefined && op.set.mode !== 'concept');
    if (modeChange && this.store.setting(`brain:${id}`)?.turns.length)
      throw new ApiError(409, '원문과 대화가 있는 보드는 예전 형식으로 되돌릴 수 없습니다.');
    // A link group can be shared with someone who cannot read its original title.
    for (const [i, op] of ops.entries()) {
      if (op.op === 'node.add' && op.node.link) ops[i] = { ...op, node: { ...op.node, title: '링크한 보드' } };
      if (op.op === 'node.update' && op.set.link) ops[i] = { ...op, set: { ...op.set, title: '링크한 보드' } };
    }
    // Keep older clients from publishing the imported legend. Sanitize the
    // same operation list used by saveDoc, addOps and the live broadcast.
    if(before.flow.brainstorm && ops.some(o=>o.op==='node.add'||o.op==='edge.add'||
       o.op==='node.update'&&['title','role','inputs','outputs'].some(k=>k in o.set)||
       o.op==='edge.update'&&'label' in o.set)){
      const safe=publicCanvasOps(before,ops,this.store.setting(`brain:${id}`)?.turns??[]);
      if(safe!==ops)safe.forEach((op,i)=>{ops[i]=op;});
    }
    const past = baseRev !== undefined && before.flow.rev > baseRev
      ? this.store.oplog(id, baseRev, true).flatMap(entry => [...opEffects(entry.ops), ...(entry.effects ?? [])])
      : [];
    const checkConflict = (touched: EditEffect[]) => {
      const conflicts = past.some(previous => touched.some(effect => {
        if (rejectConflict && !movable || effect.kind !== 'node' || previous.fields === null || effect.fields === null)
          return overlap(previous, effect);
        return overlap(previous, { ...effect, fields: effect.fields.filter(field => field !== 'x' && field !== 'y') });
      }));
      if (conflicts) throw new ApiError(409, rejectConflict ? '제안과 같은 문서 필드가 이미 바뀌었습니다.' :
        '다른 창에서 같은 필드를 바꿨습니다. 저장된 값과 초안을 비교하세요.');
    };
    if (past.length) checkConflict(opEffects(ops));
    const locale = requestLocale();
    let doc: FlowDoc;
    try { doc = previewOps(before, ops, errorStatus, locale); }
    catch (error) {
      if (!editor) this.links?.explainInnerEdit(before, ops, this.restrictedBoards(), error);
      throw error;
    }
    if (doc.nodes.some(node => node.link)) {
      const blocked = this.restrictedBoards();
      const changed = checkLinks(this.store, doc, before, blocked, errorStatus);
      const sized = this.links && changed.flatMap((node): Op[] => {
        if (node.w !== undefined && node.h !== undefined) return [];
        const size = this.links!.dimensions(doc, node, blocked);
        return [{ op: 'node.update', id: node.id, set: { w: node.w ?? size.w, h: node.h ?? size.h } }];
      });
      if (sized?.length) {
        if (past.length) checkConflict(opEffects(sized));
        doc = previewOps(doc, sized, errorStatus, locale);
        ops.push(...sized);
      }
    }
    const effects = ops.some((op) => op.op === 'node.delete' || op.op === 'edge.delete' || (op.op === 'node.update' && op.set.kind !== undefined))
      ? [...changeEffects('node', before.nodes, doc.nodes, !!before.flow.brainstorm),
         ...changeEffects('edge', before.edges, doc.edges, !!before.flow.brainstorm)]
      : [];
    if (past.length && effects.length) checkConflict(effects);
    const rev = ++doc.flow.rev;
    doc.flow.updated_at = ts;
    this.store.saveDoc(doc);
    this.store.addOps(id, { rev, actor, ops, ts, effects, ...requestFrom() }, baseRev);
    const nodes = new Set(doc.nodes.map(node => node.id));
    const edges = new Set(doc.edges.map(edge => edge.id));
    const restoredNodes = new Set(ops.flatMap(op => op.op === 'node.add' ? [op.node.id] : []));
    const restoredEdges = new Set(ops.flatMap(op => op.op === 'edge.add' ? [op.edge.id] : []));
    const threadChanges: Thread[] = [];
    for (const thread of this.store.threads(id)) {
      const targetId = thread.target_id;
      if (!targetId || thread.target_type === 'flow') continue;
      const [present, added] = thread.target_type === 'node' ? [nodes, restoredNodes] : [edges, restoredEdges];
      if (thread.status !== 'orphaned' && !present.has(targetId)) {
        const { status, claimed_by, lease_until } = thread;
        thread.orphanedFrom = { status, claimed_by, lease_until };
        thread.status = 'orphaned';
        thread.claimed_by = thread.lease_until = null;
      } else if (thread.status === 'orphaned' && present.has(targetId) && added.has(targetId)) {
        const known = thread.orphanedFrom;
        thread.status = known?.status ?? (thread.applied_rev !== null ? 'applied' : thread.proposal ? 'proposed' : 'open');
        thread.claimed_by = known?.claimed_by ?? null;
        thread.lease_until = known?.lease_until ?? null;
        delete thread.orphanedFrom;
      } else continue;
      thread.updated_at = ts;
      this.store.saveThread(thread);
      threadChanges.push(thread);
    }
    return { doc, rev, threadChanges };
  }

  edit(id: string, ops: Op[], actor: string, baseRev?: number, clientSeq?: number, editor=false) {
    const { doc, rev, threadChanges } = this.store.transaction(() => this.applyAndSave(id, ops, actor, this.time(), { baseRev, editor }));
    this.emitEdit(id, ops, actor, rev, threadChanges, clientSeq);
    return { doc, rev };
  }

  emitEdit(id: string, ops: Op[], actor: string, rev: number, threadChanges: Thread[], clientSeq?: number) {
    this.broadcast(id, { type: 'ops', rev, ops, actor, ...requestFrom(), ...(clientSeq === undefined ? {} : { client_seq: clientSeq }) });
    this.emitThreads(threadChanges);
  }

  private emitThreads(threads: Thread[]) {
    for (const thread of threads) this.broadcast(thread.flow_id, { type: 'threads', threads: [thread] });
  }

  createThread(flowId: string, actor: string, body: Record<string, unknown>, owner=false, desktop=false) {
    const thread = this.store.transaction(() => {
      const doc = this.doc(flowId);
      const target = body.target_type;
      if (target !== 'node' && target !== 'edge' && target !== 'flow') throw new ApiError(400, '대상 종류가 올바르지 않습니다.');
      const targetId = target === 'flow' && body.target_id == null ? null : text(body.target_id, 'target_id');
      if(targetId&&target!=='flow'&&body.base_rev!==undefined){
        const rev=integer(body.base_rev,'base_rev');
        const replaced=rev<0||rev>doc.flow.rev||rev<doc.flow.rev&&this.store.oplog(flowId,rev,true).some(entry=>
          entry.ops.some(op=>(op.op==='node.delete'||op.op==='edge.delete')&&op.op===target+'.delete'&&op.id===targetId||
            op.op==='node.add'&&target==='node'&&op.node.id===targetId||op.op==='edge.add'&&target==='edge'&&op.edge.id===targetId)||
          entry.effects?.some(e=>e.kind===target&&e.id===targetId&&e.fields===null));
        if(replaced)throw new ApiError(409,'대상이 교체되었습니다. 초안을 복사한 뒤 대상을 다시 선택하세요.');
      }
      const provided = body.anchor === undefined ? {} : object(body.anchor, 'anchor');
      const anchor: ThreadAnchor = {};
      if(provided.module!==undefined){
        if(!owner)throw new ApiError(403,'그룹과 연결 주석은 주인만 만들 수 있습니다.');
        const {map,step,link}=object(provided.module,'module');
        const turns=this.store.setting(`brain:${flowId}`)?.turns??[];
        if(target!=='node'||!doc.flow.brainstorm||typeof map!=='string'||typeof step!=='number'||
           (link!==undefined&&typeof link!=='number')||!targetId||!turns.some(source=>moduleNode(source,turns,map,step,link)===targetId)){
          throw new ApiError(409,'그룹이나 연결 구성이 바뀌었습니다. 대상을 다시 선택하세요.');
        }
        anchor.module=link===undefined?{map,step}:{map,step,link};
      }
      if (provided.at !== undefined) {
        if (typeof provided.at !== 'number' || provided.at < 0 || provided.at > 1) throw new ApiError(400, 'anchor.at은 0~1이어야 합니다.');
        anchor.at = provided.at;
      }
      if (target === 'edge') {
        const edge = doc.edges.find((edge) => edge.id === targetId);
        if (!edge) throw new ApiError(404, '주석을 달 선을 찾을 수 없습니다.');
        Object.assign(anchor, { source: edge.source, target: edge.target, quote: edge.label });
      } else if (target === 'node') {
        const node = doc.nodes.find((node) => node.id === targetId);
        if (!node) throw new ApiError(404, '주석을 달 노드를 찾을 수 없습니다.');
        if(anchor.module?.link===undefined)anchor.quote = node.title;
      } else {
        if (targetId !== null && targetId !== flowId) throw new ApiError(404, '주석을 달 플로우를 찾을 수 없습니다.');
        anchor.quote = optionalText(provided.quote, 'anchor.quote') ?? doc.flow.title;
      }
      const ts = this.time();
      const thread: Thread = {
        id: newId('t'), flow_id: flowId, target_type: target, target_id: targetId, anchor, status: 'open',
        assignee: body.assignee == null ? null : text(body.assignee, 'assignee'),
        claimed_by: null, lease_until: null, base_rev: doc.flow.rev, created_by: actor,
        created_at: ts, updated_at: ts, messages: [], proposal: null, applied_rev: null,
      };
      thread.created_by = this.message(thread, actor, text(body.body, 'body'), ts, desktop).author;
      this.store.saveThread(thread);
      return thread;
    });
    this.emitThreads([thread]);
    return thread;
  }

  private message(thread: Thread, actor: string, body: string, ts: string, desktop=false) {
    const message = { id: newId('m'), author: actor, body, created_at: ts,
      ...attribution(this.store, thread.flow_id, actor, body, isLocalDiscussion(this.store, desktop)) };
    thread.messages.push(message);
    return message;
  }

  private getThread(id: string) {
    const thread = this.store.thread(id);
    if (!thread) throw new ApiError(404, '주석 스레드를 찾을 수 없습니다.');
    return thread;
  }

  private update(id: string, work: (thread: Thread, ts: string) => void) {
    const thread = this.store.transaction(() => {
      const thread = this.getThread(id);
      const ts = this.time();
      work(thread, ts);
      thread.updated_at = ts;
      this.store.saveThread(thread);
      return thread;
    });
    this.emitThreads([thread]);
    return thread;
  }

  reply(id: string, actor: string, body: string, desktop=false) {
    return this.update(id, (thread, ts) => this.message(thread, actor, body, ts, desktop));
  }

  claim(id: string, actor: string, lease: number) {
    const nowMs = this.now();
    if (lease <= 0 || !Number.isFinite(new Date(nowMs + lease * 1000).getTime())) throw new ApiError(400, 'lease_s 범위가 올바르지 않습니다.');
    return this.update(id, (thread, ts) => {
      if (thread.status !== 'open' && !(thread.status === 'claimed' && Date.parse(thread.lease_until!) <= Date.parse(ts))) {
        throw new ApiError(409, '맡을 수 없는 주석 스레드입니다.');
      }
      thread.status = 'claimed';
      thread.claimed_by = actor;
      thread.lease_until = new Date(nowMs + lease * 1000).toISOString();
    });
  }

  propose(id: string, actor: string, ops: Op[], summary: string) {
    return this.update(id, (thread, ts) => {
      if (thread.applied_rev !== null || thread.status === 'resolved' || thread.status === 'orphaned') {
        throw new ApiError(409, '제안할 수 없는 주석 스레드입니다.');
      }
      const doc = this.doc(thread.flow_id);
      thread.proposal = {
        proposal_id: randomUUID(), ops, summary, base_rev: doc.flow.rev, by: actor, created_at: ts, checks: lint(previewOps(doc, ops, 400, requestLocale()), 'ko'),
      };
      thread.base_rev = doc.flow.rev;
      thread.status = 'proposed';
      thread.claimed_by = thread.lease_until = null;
    });
  }

  accept(id: string, actor: string, proposalId: string, indexes: unknown, confirmed?:unknown, reviewedRev?:unknown) {
    const { thread, rev, ops, threadChanges } = this.store.transaction(() => {
      const ts = this.time();
      const thread = this.getThread(id);
      if (thread.applied_rev !== null || thread.status !== 'proposed' || !thread.proposal) {
        throw new ApiError(409, '적용할 제안이 없습니다.');
      }
      const proposal = thread.proposal;
      if (proposal.proposal_id !== proposalId) throw new ApiError(409, '제안이 바뀌었습니다. 새 제안을 확인해 주세요.');
      const ops = selectOps(proposal.ops, indexes);
      const doc=this.doc(thread.flow_id);
      if(reviewedRev!==undefined&&reviewedRev!==doc.flow.rev)
        throw new ApiError(409,'검토 중 보드가 변경됐습니다. 수정안을 다시 확인하세요.');
      if(ops.some(op=>changesExecution(op,doc)&&(!Array.isArray(confirmed)||!confirmed.includes(proposal.ops.indexOf(op)))))
        throw new ApiError(409,'실행 의미가 바뀌는 항목을 따로 선택하세요. 실행 승인은 별도입니다.');
      const { rev, threadChanges } = this.applyAndSave(thread.flow_id, ops, actor, ts, { baseRev: proposal.base_rev, errorStatus: 409, rejectConflict:true });
      const targetRemoved = threadChanges.some(item => item.id === thread.id && item.status === 'orphaned');
      thread.status = targetRemoved ? 'orphaned' : 'applied';
      if (targetRemoved) thread.orphanedFrom = { status: 'applied', claimed_by: null, lease_until: null };
      thread.applied_rev = rev;
      thread.updated_at = ts;
      this.store.saveThread(thread);
      return { thread, rev, ops, threadChanges: threadChanges.filter((item) => item.id !== thread.id) };
    });
    this.emitEdit(thread.flow_id, ops, actor, rev, [...threadChanges, thread]);
    return { thread, rev };
  }

  reject(id: string, actor: string, proposalId: string, reason?: string) {
    return this.update(id, (thread, ts) => {
      if (thread.status !== 'proposed' || !thread.proposal) throw new ApiError(409, '거절할 제안이 없습니다.');
      if (thread.proposal.proposal_id !== proposalId) throw new ApiError(409, '제안이 바뀌었습니다. 새 제안을 확인해 주세요.');
      thread.status = 'open';
      thread.proposal = null;
      thread.claimed_by = thread.lease_until = null;
      this.message(thread, actor, reason ? tr(requestLocale(), '제안 거절: {0}', reason) : tr(requestLocale(), '제안을 거절했습니다.'), ts);
    });
  }

  resolve(id: string) {
    return this.update(id, (thread) => {
      thread.status = 'resolved';
      thread.claimed_by = thread.lease_until = null;
    });
  }
}
