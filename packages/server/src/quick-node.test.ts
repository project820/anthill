import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, normalizeNode, tr, type FlowDoc, type Op } from '@aflow/core';
import type { Editing } from './editing.ts';
import { ApiError } from './errors.ts';
import { withLocale } from './language.ts';
import { quickAdd, quickEdit } from './quick-node.ts';

const at = '2026-12-26T00:00:00.000Z';
const doc: FlowDoc = {
  flow: { id: 'board', title: '원문', layout: 'LR', rev: 7, mode: 'concept', arrange: 'free', created_at: at, updated_at: at },
  nodes: [normalizeNode({ id: 'target', kind: 'draft', title: '원문 {0}' })],
  edges: [],
};

test('빠른 추가는 지정된 제목과 본문을 보존하며 기본 제목만 번역한다', () => {
  const written: Op[][] = [];
  const editing = { doc: () => doc, edit: (_id: string, ops: Op[]) => { written.push(ops); return { rev: 8 }; } } as unknown as Editing;
  const titles = new Set<string>();
  const body = '  원문 {0} / 日本語  ';
  for (const locale of appLocales) withLocale(locale, () => {
    const given = { flow_id: 'board', anchor: 'target', base_rev: 7, body };
    const automatic = quickAdd(editing, () => [], 'actor', given);
    const custom = quickAdd(editing, () => [], 'actor', { ...given, title: 'Original {1}' });
    assert.equal(automatic.title, tr(locale, '새 노드'));
    titles.add(automatic.title);
    assert.equal(custom.title, 'Original {1}');
    assert.equal(custom.after, 'target');
    assert.equal(custom.rev, 8);
  });
  assert.equal(titles.size, appLocales.length);
  for (const ops of written) {
    assert.equal(ops[0].op, 'node.add');
    assert.equal(ops[0].node.body, body);
    assert.equal(ops[0].node.parent, 'target');
  }
});

test('언어 설정으로 빠른 편집의 판본이나 작업 필드를 우회할 수 없다', () => {
  const editing = { doc: () => doc, edit: () => assert.fail('unexpected write') } as unknown as Editing;
  for (const locale of appLocales) withLocale(locale, () => {
    assert.throws(() => quickEdit(editing, () => [], 'actor', { flow_id: 'board', target: 'target', base_rev: 6, rename: 'New' }),
      (error) => error instanceof ApiError && error.status === 409);
    assert.throws(() => quickAdd(editing, () => [], 'actor', { flow_id: 'board', anchor: 'target', title: 'a'.repeat(161) }),
      (error) => error instanceof ApiError && error.status === 400);
    assert.throws(() => quickAdd(editing, () => [], 'actor', { flow_id: 'board', anchor: 'target', title: [] }),
      (error) => error instanceof ApiError && error.status === 400 &&
        error.message === tr(locale, '{0}은(는) 비어 있지 않은 문자열이어야 합니다.', 'title'));
  });
});
