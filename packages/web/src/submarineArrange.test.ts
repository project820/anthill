import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AlreadyArranged, applyOps, boardCaptions, normalizeNode, planCommand, publicCanvasOps, type BrainTurn, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { previewDocument, readPlaces } from './diagram.ts';
import { settle, tidy, turnFlow } from './islands.ts';

const ids = [{ node: 'x', edge: 'ex' }];
/** What the button "정리" and the two for the direction save, written out here once more so that a change of either one shows. */
function pressed(stored: FlowDoc, turns: BrainTurn[], only?: string[], layout?: 'LR' | 'TB') {
  const base = boardCaptions(stored, turns), board = { ...base, nodes: base.nodes.map((node) => node.displayTitle ? { ...node, title: node.displayTitle } : node) };
  const ignored = board.edges.some((edge) => edge.branchRef) ? new Set(turns.flatMap((turn) => turn.outline?.parts.map((part) => part.edgeId) ?? [])) : undefined;
  const { ops: read, doc } = readPlaces(board, ignored), turned = !!layout && layout !== doc.flow.layout;
  const ops = turned ? turnFlow(doc, layout, ignored) : tidy(doc, only && new Set(only), ignored);
  return ops.length ? applyOps(stored, [...publicCanvasOps(board, read, turns), ...publicCanvasOps(doc, settle(doc, ops, ignored), turns)]) : undefined;
}
const turn = (edges: string[]) => ({ id: 't', targetId: 'n0', createdAt: 'm1', status: 'done', outline: { parts: edges.map((edgeId) => ({ title: '', nodeId: 'n1', edgeId })) },
  graph: { steps: [{ title: '아주 길게 적은 첫 단계의 실제 이름입니다', actor: '점장', parts: [] }], links: [] } }) as unknown as BrainTurn;

/** Folders within folders, folded or not, joins and loops, nodes held in place, bent lines, names of another length than the stored ones. */
function board(seed: number): { doc: FlowDoc; turns: BrainTurn[] } {
  const random = (most: number) => { seed = seed * 16807 % 2147483647; return seed % most; };
  const count = 4 + random(12), groups = random(3), layout = random(2) ? 'LR' : 'TB', sourced = random(3) === 0, concept = random(4) > 0, auto = !groups && random(4) === 0;
  const folder = (i: number) => i && random(3) === 0 ? 'g' + random(i) : undefined;
  const nodes: FlowNode[] = Array.from({ length: groups }, (_, i) => { const group = folder(i); return normalizeNode({ id: 'g' + i, kind: 'group', title: '묶음 ' + i, order: 100 + i, x: random(1500), y: random(900), collapsed: random(3) === 0, ...(group && { group }) }); });
  for (let i = 0; i < count; i++) {
    const group = groups && random(2) ? 'g' + random(groups) : undefined;
    nodes.push(normalizeNode({ id: 'n' + i, kind: random(6) ? 'draft' : 'note', title: i === 2 ? '단계 1' : 'n' + i, order: i, x: random(1200), y: random(800), pinned: random(3) === 0, parent: i && random(3) === 0 ? 'n' + random(i) : null,
      ...(group && { group }), ...(random(7) === 0 && { fixed: true }), ...(i === 1 && { displayTitle: '화면에는 이렇게 훨씬 길게 보이는 이름' }), ...(i === 2 && { stageRef: { map: 'm1', step: 0 } }) }));
  }
  const all = nodes.map(({ id }) => id), taken = new Set<string>(), edges: FlowDoc['edges'] = [];
  for (let i = 0; i < count + random(4); i++) {
    const source = all[random(all.length)], target = all[random(all.length)];
    if (source === target || taken.has(source + target)) continue;
    taken.add(source + target);
    edges.push({ id: 'e' + i, source, target, label: random(3) ? '' : '선 ' + i, ...(random(4) === 0 && { bend: { x: random(80), y: random(80), ...(random(2) && { mid: true }) } }), ...(sourced && i % 3 === 0 && { branchRef: { map: 'm1', step: 0, link: 0 } }) });
  }
  return { doc: { flow: { id: 'f', title: '', layout, rev: 1, created_at: '', updated_at: '', ...(concept ? { mode: 'concept', brainstorm: true } : {}), ...(!auto && { arrange: 'free' }) } as FlowDoc['flow'], nodes, edges }, turns: concept ? [turn(edges.filter((_, i) => i % 4 === 1).map(({ id }) => id))] : [] };
}
const seen = ({ flow, nodes, edges }: FlowDoc) => ({ layout: flow.layout, arrange: flow.arrange, nodes, edges });

test('말로 한 정렬과 단추로 한 정렬이 노드, 선, 그룹, 고정, 방향까지 똑같다', () => {
  let same = 0, still = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const { doc, turns } = board(seed), before = structuredClone(doc), one = doc.nodes[seed % doc.nodes.length].id;
    for (const [nodes, layout] of [[undefined, undefined], [[one], undefined], [undefined, 'LR'], [undefined, 'TB'], [[one], doc.flow.layout === 'LR' ? 'TB' : 'LR']] as [string[] | undefined, 'LR' | 'TB' | undefined][]) {
      const wanted = pressed(doc, turns, nodes, layout);
      let ops: Op[];
      try { ({ ops } = planCommand(doc, { type: 'arrange', ...(nodes && { nodes }), ...(layout && { layout }) }, ids, turns)); }
      catch (error) {
        assert.ok(error instanceof AlreadyArranged, seed + String(error));
        // Then the button moves nothing that can be seen either.
        const shown = readPlaces(boardCaptions(doc, turns)).doc;
        if (wanted && !doc.nodes.some(({ collapsed }) => collapsed)) assert.deepEqual(wanted.nodes.map(({ id, x, y }) => [id, x, y]), shown.nodes.map(({ id, x, y }) => [id, x, y]), String(seed));
        still++;
        continue;
      }
      assert.ok(wanted, String(seed));
      assert.deepEqual(seen(applyOps(doc, ops)), seen(wanted), seed + JSON.stringify([nodes, layout]));
      same++;
    }
    assert.deepEqual(doc, before, '원본은 그대로다');
  }
  assert.ok(same > 1500 && still < 300, same + ' ' + still);
});

test('정렬한 미리보기에 뜬 자리가 저장한 뒤의 자리와 같다', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { doc } = board(seed), plain = { ...doc, nodes: doc.nodes.map(({ displayTitle: _, stageRef: __, ...node }) => node), edges: doc.edges.map(({ branchRef: _, ...edge }) => edge) };
    let ops: Op[];
    try { ({ ops } = planCommand(plain, { type: 'arrange' }, ids)); } catch { continue; }
    const after = applyOps(plain, ops), spots = (one: FlowDoc) => one.nodes.map(({ id, x, y }) => [id, x, y]);
    assert.deepEqual(spots(previewDocument(plain, ops).doc), spots(after), String(seed));
  }
});
