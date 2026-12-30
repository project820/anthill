import { AlreadyArranged, CommandError, atStep, editOf, evenAlready, makes, mapIds, planEdit, problems, type AgentOps, type AgentPlan, type AgentStep, type AtomicEdit } from './agentCommand.ts';
import type { MadeSteps } from './agentPlaces.ts';
import type { BrainTurn } from './brainstorm.ts';
import { opsBetween, planEdits, type PlannedEdit, type StepIds } from './boardEdit.ts';
import { applyOps } from './ops.ts';
import type { FlowDoc, Op } from './types.ts';

/** The ops for one edit or for a whole plan on this board. Each step is worked out on the board the steps before it lead to; if one cannot be done, none is. again: it was saved and taken back before, so a place that was pointed at gives way to what lies there now. */
export function planCommand(doc: FlowDoc, command: AtomicEdit | AgentPlan | AgentOps, ids: readonly StepIds[], turns: readonly BrainTurn[] = [], again = false): PlannedEdit {
  if (command.type === 'edit') return planEdits(doc, command.ops, ids, turns);
  const edits = command.type === 'plan' ? command.steps : [command], so: MadeSteps = { fresh: new Set(), held: new Set(), again };
  if (ids.length < edits.length) throw new Error('planCommand needs IDs for each step');
  if (command.type !== 'plan') {
    const edit = planEdit(doc, command, ids[0], turns, so);
    return command.type === 'arrange' ? { ...edit, ops: opsBetween(doc, applyOps(doc, edit.ops)) } : edit;
  }
  const steps: AgentStep[] = [], notes: string[] = [], nodes = new Set<string>(), edges = new Set<string>();
  let now = doc, whole: true | undefined;
  const last = (edit: AtomicEdit) => Number(edit.type === 'arrange');
  for (const [i, edit] of [...edits.entries()].sort(([, a], [, b]) => last(a) - last(b))) atStep(i + 1, () => {
    let made: ReturnType<typeof editOf>;
    try { made = editOf(now, realEdit(edit, ids), ids[i], turns, so); }
    catch (error) {
      if (!(error instanceof AlreadyArranged) || edits.every(last)) throw error;
      // The other steps are still to be done.
      made = { ops: [], targets: { nodes: [], edges: [] }, notes: [], ...evenAlready(error, doc, now, realEdit(edit, ids) as Extract<AtomicEdit, { type: 'arrange' }>, turns) };
    }
    const { ops, summary, targets, notes: said } = made, next = applyOps(now, ops);
    whole ||= made.whole;
    problems(now, next);
    now = next;
    remember(so, edit, ids[i].node);
    notes.push(...said);
    targets.nodes.forEach((id) => nodes.add(id));
    targets.edges.forEach((id) => edges.add(id));
    steps[i] = { type: edit.type, summary, ...(makes(edit, 'node') && { node: ids[i].node }), ...(makes(edit, 'edge') && { edge: ids[i].edge }) };
  });
  // Undo compares the board with what an op left there, so a state in between must not be in it.
  const ops = opsBetween(doc, now);
  if (!ops.length) throw new CommandError('invalid', '모두 하고 나면 바뀌는 것이 없습니다.');
  const made = new Set(steps.flatMap(({ node, edge }) => [node, edge])), madeLast = (all: Set<string>) => [...[...all].filter((id) => !made.has(id)), ...[...all].filter((id) => made.has(id))];
  return { ops, summary: steps.map((step) => step.summary).join(' / '), targets: { nodes: madeLast(nodes), edges: madeLast(edges) }, warnings: [...new Set([...notes, ...problems(doc, now)])], steps, ...(whole && { whole }) };
}

/** Notes what a step made, for the places of the steps after it. */
export function remember(made: MadeSteps, edit: AtomicEdit, node: string) {
  if (edit.type === 'add' && edit.at) made.held.add(node);
  else if (edit.type === 'insert' || edit.type === 'add' && edit.after !== undefined) made.fresh.add(node);
}

/** A step with the IDs that "$1" stands for. */
export function realEdit(edit: AtomicEdit, ids: readonly StepIds[]): AtomicEdit {
  return mapIds(edit, (id, slot) => id.startsWith('$') ? ids[Number(id.slice(1)) - 1]?.[slot] ?? id : id);
}
