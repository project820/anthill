import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from './index.ts';
import { sampleContactFlow } from './sample.fixture.ts';

test('C1 field changes', () => {
  const before = sampleContactFlow();
  for (const [where, groups] of Object.entries({
    flow: { silent: 'rev updated_at created_at layout theme canvas arrange styles', words: 'title', settings: 'mode goal unknown' },
    nodes: { silent: 'x y w h pinned fixed color style collapsed order room promptResult', links: 'group parent rule join gate outcomes link savedOutputConditions',
      words: 'title body displayTitle', settings: 'kind agent model effort skills inputs outputs tools_allow tools_deny run effects output_schema unknown' },
    edges: { silent: 'style bend', links: 'source target source_port target_port source_inner target_inner when type', words: 'label description relation' },
  })) {
    for (const [kind, keys] of Object.entries(groups)) for (const key of keys.split(' ')) {
      const after = structuredClone(before);
      const row = where === 'flow' ? after.flow : where === 'nodes' ? after.nodes[0] : after.edges[0];
      Object.assign(row, { [key]: 'changed' });
      const change = core.flowChange(before, after);
      if (kind === 'silent') assert.equal(change, undefined, key);
      else assert.deepEqual(change, { added: [], removed: [], links: [], settings: [], words: [], [kind]: [row.id] }, key);
    }
  }
  const after = structuredClone(before);
  after.nodes.reverse();
  after.edges.reverse();
  assert.equal(core.flowChange(before, after), undefined);
  after.nodes[0].id = 'newNode';
  after.edges[0].id = 'newEdge';
  assert.deepEqual(core.flowChange(before, after), {added:['newNode','newEdge'], removed:['end','e8'], links:[], settings:[], words:[]});
});

test('line type names, meaning and appearance', () => {
  const doc = sampleContactFlow();
  doc.flow.edge_types = [{id:'custom',name:'A',description:'a',exec:false,style:{color:'blue'}}];
  const next = structuredClone(doc), line = next.flow.edge_types![0];
  line.style.color = 'red';
  assert.equal(core.flowChange(doc,next),undefined);
  line.name = 'B';
  line.description = 'b';
  assert.deepEqual(core.flowChange(doc,next)?.words,[doc.flow.id]);
  line.exec = true;
  assert.deepEqual(core.flowChange(doc,next)?.links,[doc.flow.id]);
});
