import assert from 'node:assert/strict';
import test from 'node:test';
import { foldsAway, hiddenIn } from './hidden.ts';
import { normalizeNode, type FlowDoc } from './index.ts';

type Shape = Record<string, { in?: string; folded?: boolean }>;
/** Groups are the ones that say whether they are folded. A line is written as its two ends. */
const board = (nodes: Shape, lines: string[] = []) => ({ flow: {}, nodes: Object.entries(nodes).map(([id, { in: group, folded }]) => normalizeNode({ id, title: id, kind: folded === undefined ? 'draft' : 'group', group, ...(folded !== undefined && { collapsed: folded }) })),
  edges: lines.map((line) => { const [source, target] = line.split('-'); return { id: line, source, target, label: '' }; }) }) as unknown as FlowDoc;

test('접힌 묶음 안의 노드와, 한쪽 끝이라도 그 안에 있는 선이 가려진다', () => {
  const doc = board({ out: {}, g: { folded: true }, inner: { in: 'g', folded: false }, deep: { in: 'inner' }, a: { in: 'g' } }, ['out-a', 'deep-a', 'out-g']);
  assert.deepEqual([...hiddenIn(doc)].sort(), ['a', 'deep', 'deep-a', 'inner', 'out-a']);
  assert.equal(hiddenIn(board({ out: {}, g: { folded: false }, a: { in: 'g' } }, ['out-a'])).size, 0);
});

test('보이던 것이 하나라도 가려지면 경계이고, 가려진 것이 없으면 아니다', () => {
  const open = board({ out: {}, g: { folded: false }, a: { in: 'g' }, shut: { folded: true }, b: { in: 'shut' } }, ['out-a']);
  const cases: [string, FlowDoc, boolean][] = [
    ['그대로', open, false],
    ['접기', board({ out: {}, g: { folded: true }, a: { in: 'g' }, shut: { folded: true }, b: { in: 'shut' } }, ['out-a']), true],
    ['접힌 묶음으로 옮기기', board({ out: { in: 'shut' }, g: { folded: false }, a: { in: 'g' }, shut: { folded: true }, b: { in: 'shut' } }, ['out-a']), true],
    ['선 지우기', board({ out: {}, g: { folded: false }, a: { in: 'g' }, shut: { folded: true }, b: { in: 'shut' } }, []), false],
    ['접으면서 지우기', board({ out: {}, g: { folded: true }, shut: { folded: true }, b: { in: 'shut' } }), true],
    ['지우고 다른 이름으로 접힌 곳에 넣기', board({ out: {}, g: { folded: false }, shut: { folded: true }, b: { in: 'shut' }, again: { in: 'shut' } }), true],
    ['지우기', board({ out: {}, g: { folded: false }, shut: { folded: true }, b: { in: 'shut' } }), false],
    ['펼치기', board({ out: {}, g: { folded: false }, a: { in: 'g' }, shut: { folded: false }, b: { in: 'shut' } }, ['out-a']), false],
    ['접힌 곳에 새로 넣기', board({ out: {}, g: { folded: false }, a: { in: 'g' }, shut: { folded: true }, b: { in: 'shut' }, c: { in: 'shut' } }, ['out-a']), true],
  ];
  for (const [name, after, folds] of cases) assert.equal(foldsAway(open, after), folds, name);
  const line = board({ a: {}, b: {}, g: { folded: true }, c: { in: 'g' } }, ['a-b']), turned = { ...line, edges: [{ ...line.edges[0], target: 'c' }] };
  assert.equal(foldsAway(line, turned), true, 'a line alone');
  assert.equal(foldsAway(board({ g: { folded: false } }), board({ g: { folded: true } })), false, 'nothing is in it');
});

test('가려진 채로 글이 바뀌거나 새로 생기면 경계이고, 글 아닌 값이 바뀌거나 가려진 것이 없어지면 아니다', () => {
  const was = board({ out: {}, g: { folded: true }, a: { in: 'g' }, b: { in: 'g' }, sub: { in: 'g', folded: true } }, ['a-b', 'out-a']);
  const node = (id: string, set: object): FlowDoc => ({ ...was, nodes: was.nodes.map((one) => one.id === id ? { ...one, ...set } : one) }), line = (set: object): FlowDoc => ({ ...was, edges: was.edges.map((one, i) => i ? one : { ...one, ...set }) });
  const port = { id: 'p', label: '표' };
  for (const [name, after] of Object.entries({
    title: node('a', { title: '새 이름' }), body: node('a', { body: '합친 글' }), answer: node('a', { answer: '적은 글' }), role: node('a', { role: '맡은 일' }), shown: node('a', { displayTitle: '보이는 이름' }), group: node('sub', { title: '속 묶음' }),
    port: node('a', { inputs: [port] }), told: node('a', { outputs: [{ ...port, description: '뜻' }] }), pick: node('a', { control: { kind: 'pick', options: [{ name: '가', text: '글' }], picked: [] } }), file: node('a', { files: [{ id: 'f', name: '이름.txt', type: '', size: 1, reads: 'none' }] }), task: node('a', { run: ['echo', '글'] }),
    label: line({ label: '이름' }), when: line({ when: '조건' }), description: line({ description: '설명' }),
    node: { ...was, nodes: [...was.nodes, { ...was.nodes[2], id: 'new' }] }, line: { ...was, edges: [...was.edges, { id: 'new', source: 'out', target: 'b', label: '' }] },
  })) assert.equal(foldsAway(was, after), true, name);
  for (const [name, after] of Object.entries({
    place: node('a', { x: 900, y: 9, w: 5, h: 5, order: 4, parent: 'b', pinned: true, fixed: true, room: [] }), looks: node('a', { color: 'red', style: { shape: 'pill' } }), into: node('a', { group: 'sub' }), folding: node('sub', { collapsed: false }), runs: node('a', { model: 'm', effort: 'low', retry_max: 3 }), empty: node('a', { answer: '', inputs: [], role: undefined }),
    bend: line({ bend: { x: 1, y: 2 }, style: { dash: true } }), ends: line({ target: 'sub' }), less: { ...was, nodes: was.nodes.filter(({ id }) => id !== 'b'), edges: [] },
    out: node('out', { title: '보이는 글', body: '바뀜' }), group: node('g', { title: '보이는 묶음' }), 'out of it': node('g', { collapsed: false }),
  })) assert.equal(foldsAway(was, after), false, name);
});
