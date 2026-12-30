import type { BrainTurn } from './brainstorm.ts';
import type { FlowDoc, FlowEdge, FlowNode, Op, Port } from './types.ts';

// The stored document, undo and collaboration need stable references, not generated words.
type NodeFields = Pick<Extract<Op, { op: 'node.update' }>['set'], 'title' | 'role' | 'titleLiteral' | 'roleLiteral' | 'inputs' | 'outputs'>;
type EdgeFields = Pick<Extract<Op, { op: 'edge.update' }>['set'], 'label' | 'labelLiteral'>;

function captions(turns: readonly BrainTurn[], display: boolean) {
  const plans = new Map(turns.flatMap(turn => {
    const graph = turn.graph ?? turn.previousGraph ?? (!display ? turn.detachedGraph : undefined);
    return graph ? [[turn.createdAt, graph] as const] : [];
  }));

  function swap<T extends object, K extends keyof T, F extends keyof T>(
    value: T, key: K, flag: F, original: string | undefined, placeholder: string, update = false,
  ): T {
    if (!original || original === placeholder || typeof value[key] !== 'string') return value;
    if (display) {
      // Old records have no flag. The original format used this exact placeholder.
      return value[key] === placeholder && value[flag] !== true ? { ...value, [key]: original } : value;
    }
    if (value[key] === original) {
      // Retain support for older clients which include hydrated captions in edits.
      return { ...value, [key]: placeholder, ...(update && { [flag]: false }) };
    }
    if (update && value[key] === placeholder && !(flag in value)) return { ...value, [flag]: true };
    return value;
  }

  function node<T extends NodeFields>(value: T, ref: FlowNode['stageRef'], update = false, prior?: NodeFields): T {
    if (!ref) return value;
    const plan = plans.get(ref.map), step = plan?.steps[ref.step];
    if (!plan || !step) return value;
    const next = {
      ...swap(swap(value, 'title', 'titleLiteral', step.title, '단계 ' + (ref.step + 1), update),
        'role', 'roleLiteral', step.actor, '역할 ' + (ref.step + 1), update),
    };
    for (const key of ['inputs', 'outputs'] as const) {
      const ports = value[key];
      if (!Array.isArray(ports)) continue;
      const previous = new Map(prior?.[key]?.map(port => [port.id, port]));
      next[key] = ports.map((port: Port) => {
        const link = /^link_(\d+)$/.exec(port.id);
        if (!link) return port;
        const index = Number(link[1]), old = previous.get(port.id);
        const placeholder = '전달 ' + (index + 1);
        const changedLabel = update && (old?.label !== port.label || old.labelLiteral !== port.labelLiteral);
        return swap(port, 'label', 'labelLiteral', plan.links[index]?.label, placeholder, changedLabel);
      });
    }
    return next;
  }

  function edge<T extends EdgeFields>(value: T, ref: FlowEdge['branchRef'], update = false): T {
    if (!ref) return value;
    return swap(value, 'label', 'labelLiteral', plans.get(ref.map)?.links[ref.link]?.label, '전달 ' + (ref.link + 1), update);
  }
  return { node, edge };
}

export function boardCaptions(doc: FlowDoc, turns: readonly BrainTurn[], display = true): FlowDoc {
  if (!doc.flow.brainstorm || !turns.length) return doc;
  const text = captions(turns, display);
  return { ...doc, nodes: doc.nodes.map(n => text.node(n, n.stageRef)), edges: doc.edges.map(e => text.edge(e, e.branchRef)) };
}

export function publicCanvasOps(doc: FlowDoc, ops: Op[], turns: readonly BrainTurn[]): Op[] {
  if (!doc.flow.brainstorm || !turns.some(t => t.graph || t.previousGraph || t.detachedGraph)) return ops;
  const text = captions(turns, false);
  const nodes = new Map<string, NodeFields & { stageRef?: FlowNode['stageRef'] | null }>(doc.nodes.map(n => [n.id, n]));
  const edges = new Map(doc.edges.map(e => [e.id, e.branchRef]));
  return ops.map(op => {
    if (op.op === 'node.add') {
      const node = text.node(op.node, op.node.stageRef);
      nodes.set(node.id, node);
      return { ...op, node };
    }
    if (op.op === 'edge.add') {
      edges.set(op.edge.id, op.edge.branchRef);
      return { ...op, edge: text.edge(op.edge, op.edge.branchRef) };
    }
    if (op.op === 'node.update') {
      const prior = nodes.get(op.id), ref = prior?.stageRef ?? op.set.stageRef;
      const set = text.node(op.set, ref ?? undefined, true, prior);
      nodes.set(op.id, { ...prior, ...set });
      return { ...op, set };
    }
    if (op.op === 'edge.update') {
      const ref = edges.get(op.id) ?? op.set.branchRef ?? undefined;
      if ('branchRef' in op.set) edges.set(op.id, op.set.branchRef ?? undefined);
      return { ...op, set: text.edge(op.set, ref, true) };
    }
    return op;
  });
}
