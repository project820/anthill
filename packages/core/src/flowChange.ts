import type { FlowDoc } from './types.ts';

export interface FlowChange { added: string[]; removed: string[]; links: string[]; settings: string[]; words: string[] }

const appearance = {
  flow:new Set(['layout','theme','canvas','styles','arrange','rev','created_at','updated_at']),
  node:new Set(['x','y','w','h','room','order','color','style','pinned','fixed','collapsed',
    // Only a mark of where a title came from. It goes with the first edit by hand, even one of color.
    'promptResult']),
  edge:new Set(['style','bend']),
};
const links = new Set(['source','target','source_inner','target_inner','source_port','target_port','type','when',
  'group','parent','rule','gate','join','outcomes','savedOutputConditions','link']);
const words = new Set(['title','body','displayTitle','label','description','relation']);

// A new snapshot can have the same objects with different key order.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key,value]) => Object.hasOwn(b,key) && equal(value, b[key as keyof typeof b]));
}

/** What changed in the meaning of a board. Undefined when only its look did. */
export function flowChange(before: FlowDoc, after: FlowDoc): FlowChange | undefined {
  const change: FlowChange = { added:[], removed:[], links:[], settings:[], words:[] };
  function compare<T extends {id:string}>(kind:keyof typeof appearance, previous:T[], next:T[]) {
    const old = new Map(previous.map(item => [item.id,item]));
    for (const item of next) {
      const was = old.get(item.id);
      if (!was) { change.added.push(item.id); continue; }
      old.delete(item.id);
      if (was === item) continue;
      const categories = new Set<keyof FlowChange>();
      for (const key of new Set([...Object.keys(was), ...Object.keys(item)])) {
        if (appearance[kind].has(key)) continue;
        if (key === 'edge_types' && kind === 'flow') {
          const oldTypes = new Map(before.flow.edge_types?.map(type => [type.id,type]));
          for (const type of after.flow.edge_types ?? []) {
            const prior = oldTypes.get(type.id);
            oldTypes.delete(type.id);
            if (!prior || prior.exec !== type.exec) categories.add('links');
            if (prior && (prior.name !== type.name || prior.description !== type.description)) categories.add('words');
          }
          if (oldTypes.size) categories.add('links');
        } else if (!equal(was[key as keyof T],item[key as keyof T])) {
          categories.add(links.has(key) ? 'links' : words.has(key) ? 'words' : 'settings');
        }
      }
      for (const group of categories) change[group].push(item.id);
    }
    change.removed.push(...old.keys());
  }
  compare('flow',[before.flow],[after.flow]);
  compare('node',before.nodes,after.nodes);
  compare('edge',before.edges,after.edges);
  return Object.values(change).some(ids => ids.length) ? change : undefined;
}
