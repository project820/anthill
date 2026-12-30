import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { BrainInput, BrainOutput, BrainTurn, Op } from '@aflow/core';
import { Brainstorm } from './brainstorm.ts';
import { Editing } from './editing.ts';
import { Store } from './store.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const editing = new Editing(store, Date.now, () => {});
  const {flow, nodes} = editing.create('첫 생각', 'concept', 'brainstorm');
  const id = flow.id, root = nodes[0].id;
  const inputs: BrainInput[] = [];
  let finish!: (result: BrainOutput) => void;
  const brain = new Brainstorm(store, editing, input => new Promise(resolve => {
    inputs.push(input);
    finish = resolve;
  }), Date.now, () => {});
  t.after(() => { brain.close(); store.close(); });
  const doc = () => editing.doc(id);
  const read = () => brain.read(id);
  const edit = (...ops: Op[]) => editing.edit(id, ops, 'tester');
  let serial = 0;
  function command(fields: object) {
    return brain.command(id, 'tester', {version: read().version, rev: doc().flow.rev, ...fields});
  }
  function write(text: string, targetId = root) {
    return command({action:'write', requestId:'manual-0' + ++serial, text, targetId}).turns.at(-1)!;
  }
  function ask(targetId = root) {
    command({action:'ask', requestId:'question-' + ++serial, text:'달 기지', lens:'explore', targetId});
    return inputs.at(-1)!;
  }
  async function answer() {
    finish({reply:'시설', understanding:'탐사', ideas:[
      {title:'온실', why:'식량', kind:'idea'}, {title:'통신', why:'연락', kind:'test'},
    ]});
    await setImmediate();
  }
  function act(turn: BrainTurn, action: 'adopt'|'undo', index = 0) {
    return command({action, turnId:turn.id, ideaId:turn.ideas[index].id}).turns.find(t => t.id === turn.id)!;
  }
  return {store, id, root, doc, read, edit, write, ask, answer, act};
}

for (const persistent of [false, true]) {
  test('응답 저장 실패 후 대기 해제와 오류 복구 ' + (persistent ? '지속 장애' : '일시 장애'), async t => {
    const f = fixture(t);
    f.ask();
    const fail = t.mock.method(f.store, 'setSetting', () => { throw new Error('가상 저장 장애'); },
      {times: persistent ? Infinity : 1});
    await f.answer();
    fail.mock.restore();
    if (!persistent) assert.equal(f.store.setting(`brain:${f.id}`)?.turns[0].status, 'error');
    const failed = f.read().turns[0];
    assert.equal(failed.status, 'error');
    assert.doesNotMatch(failed.error!, /가상 저장 장애/);
    assert.deepEqual(failed.ideas, []);
    f.ask();
    await f.answer();
    assert.equal(f.read().turns[1].status, 'done');
  });
}

for (const field of ['보드 주제', '상위 제목', '상위 경로']) {
  for (const late of [true, false]) {
    test(field + ' 변경 시 ' + (late ? '늦은 응답을 버린다' : '기존 채택을 막는다'), async t => {
      const f = fixture(t);
      f.write('달 기지');
      const parent = f.write('시설').ideas[0].nodeId!;
      const leaf = f.write('식량', parent).ideas[0].nodeId!;
      f.ask(leaf);
      if (!late) await f.answer();
      if (field === '보드 주제') f.edit({op:'flow.update', set:{title:'다른 기지'}});
      else f.edit({op:'node.update', id:parent, set:field === '상위 제목' ? {title:'착륙'} : {parent:null}});
      if (late) await f.answer();
      const turn = f.read().turns.at(-1)!;
      assert.equal(turn.status, 'stale');
      if (late) assert.deepEqual(turn.ideas, []);
      else assert.throws(() => f.act(turn, 'adopt'), {status:409});
    });
  }
}

test('직접 쓴 가지를 되돌리면 원문은 제외하고 첫 생각은 유지한다', t => {
  const f = fixture(t);
  f.write('달 기지');
  const manual = f.write('철회할 가지\n철회할 본문');
  f.act(manual, 'undo');
  assert.deepEqual(f.ask().recent.map(r => r.text), ['달 기지']);
});

for (const manual of [false, true]) {
  test((manual ? '직접 쓴' : '채택한') + ' 가지의 ID를 재사용해도 연결과 채택 내역을 승계하지 않는다', async t => {
    const f = fixture(t);
    f.write('달 기지');
    let turn: BrainTurn;
    if (manual) turn = f.write('온실');
    else {
      f.ask();
      await f.answer();
      turn = f.act(f.read().turns.at(-1)!, 'adopt');
    }
    const id = turn.ideas[0].nodeId!;
    const before = f.doc();
    f.edit({op:'node.delete', id}, {op:'node.add', node:{...before.nodes.find(n => n.id === id)!, title:'새 가지'}},
      {op:'edge.add', edge:before.edges[0]});
    const replaced = f.doc();
    assert.throws(() => f.act(turn, 'undo'), {status:409});
    assert.deepEqual(f.doc(), replaced);
    const recent = f.ask().recent;
    assert.deepEqual(recent.flatMap(r => r.accepted), []);
    assert.equal(f.read().turns[1].ideas[0].nodeId, undefined);
    if (manual) assert.deepEqual(recent.map(r => r.text), ['달 기지']);
  });
}

for (const late of [true, false]) {
  test('같은 제목을 ' + (late ? '응답 전에' : '응답 후에') + ' 직접 추가하면 해당 후보만 채택을 막는다', async t => {
    const f = fixture(t);
    f.ask();
    if (!late) await f.answer();
    const other = f.write('온실').ideas[0].nodeId!;
    f.edit({op:'node.update', id:f.root, set:{x:400}}, {op:'node.update', id:other, set:{body:'독립적인 변경'}});
    if (late) await f.answer();
    const turn = f.read().turns[0];
    assert.equal(turn.status, 'done');
    assert.throws(() => f.act(turn, 'adopt'), {status:409});
    f.act(turn, 'adopt', 1);
    assert.deepEqual(f.doc().nodes.map(n => n.title), ['달 기지','온실','통신']);
  });
}

test('첫 생각과 직접 붙인 목록은 보존하고 다른 경로의 같은 제목은 허용한다', async t => {
  const f = fixture(t);
  f.write('달 기지');
  const list = '시설\n- 온실\n- 통신';
  const parent = f.write(list).ideas[0].nodeId!;
  f.ask();
  f.write('온실', parent);
  f.edit({op:'node.update', id:parent, set:{title:'다른 시설'}});
  await f.answer();
  const adopted = f.act(f.read().turns[2], 'adopt');
  assert.equal(adopted.ideas[0].status, 'adopted');
  const doc = f.doc();
  assert.equal(doc.flow.title, '달 기지');
  assert.equal(doc.nodes[0].title, '달 기지');
  assert.equal(doc.nodes.find(n => n.id === parent)?.body, list);
  assert.deepEqual(doc.nodes.filter(n => n.title === '온실').map(n => n.parent), [parent, f.root]);
});
