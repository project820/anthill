/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyOps, contrast, getTheme, resolveEdgeStyle, resolveNodeStyle, THEMES, type FlowDoc } from '@aflow/core';
import { StylePanel } from './StylePanel.tsx';
import { followsSystem, readable, resolveCanvasTheme, schemeSource, systemAppearance, wireInk } from './canvasTheme.ts';

const doc: FlowDoc = {
  flow: { id: 'test', title: '가상 보드', layout: 'LR', rev: 0, created_at: '', updated_at: '' },
  nodes: [], edges: [],
};

test('신규 보드와 격자만 지정한 보드는 시스템 전환을 즉시 따르고 구독을 해제한다', () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  const source = schemeSource(media);
  const flow = { canvas: { grid: 'dots' as const } };
  const read = () => resolveCanvasTheme(flow, source.snapshot()).theme;
  assert.deepEqual(read(), getTheme());
  assert.deepEqual(resolveCanvasTheme(doc.flow, true), resolveCanvasTheme(flow, true));
  const changes: boolean[] = [];
  const unsubscribe = source.subscribe(() => changes.push(read().dark));
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  assert.equal(read().canvas, getTheme('slate').canvas);
  assert.ok(contrast(read().canvas, read().ink) >= 3);
  assert.ok(contrast(read().canvas, resolveCanvasTheme(flow, true).labelInk) >= 4.5);
  assert.equal(read().shape, getTheme().shape);
  assert.deepEqual(read().roles, getTheme().roles);
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  unsubscribe();
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, [true, false]);
  assert.equal(schemeSource().snapshot(), false);
  assert.deepEqual(flow, { canvas: { grid: 'dots' } });
});

test('명시한 테마는 신호등을 포함해 모두 고정하고 라벨 대비는 4.5 이상으로 유지한다', () => {
  for (const base of THEMES) {
    const flow = { theme: base.id };
    assert.equal(followsSystem(flow), false);
    const { theme, labelInk } = resolveCanvasTheme(flow, !base.dark);
    assert.deepEqual(theme, base);
    assert.ok(contrast(theme.canvas, labelInk) >= 4.5, base.id);
  }
});

test('직접 지정한 배경이 테마보다 우선하고 선과 노드의 개별 색은 유지한다', () => {
  for (const color of ['#ffffff', '#000', '#1e1e20', '#777777', '#4b5563']) {
    for (const id of [undefined, 'signal', 'slate']) {
      const flow = { theme: id, canvas: { color } };
      assert.equal(followsSystem(flow), false);
      const light = resolveCanvasTheme(flow, false);
      const { theme, labelInk } = light;
      assert.deepEqual(resolveCanvasTheme(flow, true), light);
      assert.equal(theme.canvas, color);
      assert.ok(contrast(theme.canvas, labelInk) >= 4.5);
      assert.ok(contrast(theme.canvas, resolveEdgeStyle({}, {}, theme).color) >= 3);
      const edge_types = [{ id: 'type', name: '선', exec: true, description: '', style: { color: '#225566' } }];
      assert.equal(resolveEdgeStyle({ type: 'type' }, { edge_types }, theme).color, '#225566');
      assert.equal(resolveEdgeStyle({ type: 'type', style: { color } }, { edge_types }, theme).color, color);
      const node = resolveNodeStyle({ kind: 'draft', style: { fill: '#123456', text: '#abcdef' } }, theme);
      assert.equal(node.fill, '#123456');
      assert.equal(node.text, '#abcdef');
    }
  }
});

test('자동 복귀는 기존 flow.update 한 번으로 테마와 색만 지우고 격자를 유지한다', () => {
  const flow = { ...doc.flow, theme: 'ocean', canvas: { color: '#333333', grid: 'lines' as const } };
  const set = systemAppearance(flow);
  const updated = applyOps({ ...doc, flow }, [{ op: 'flow.update', set }]);
  assert.deepEqual(updated.flow, { ...doc.flow, canvas: { grid: 'lines' } });
  assert.equal(followsSystem(updated.flow), true);
  assert.equal(flow.canvas.color, '#333333');
  assert.deepEqual(systemAppearance({ canvas: { color: '#fff' } }), { theme: null, canvas: null });
});

test('미지정과 신호등 직접 선택을 테마 패널에서 구별한다', () => {
  const panel = (flow: FlowDoc['flow']) => renderToStaticMarkup(createElement(StylePanel, {
    doc: { ...doc, flow }, edit: () => false,
  }));
  const automatic = panel(doc.flow);
  assert.ok(automatic.includes('aria-label="시스템 자동" aria-pressed="true"'));
  assert.ok(automatic.includes('aria-label="신호등 테마" aria-pressed="false"'));
  const selected = panel({ ...doc.flow, theme: 'signal' });
  assert.ok(selected.includes('aria-label="시스템 자동" aria-pressed="false"'));
  assert.ok(selected.includes('aria-label="신호등 테마" aria-pressed="true"'));
  assert.ok(panel({ ...doc.flow, canvas: { color: '#ffffff' } }).includes('aria-label="시스템 자동" aria-pressed="false"'));
});

test('선 색은 모든 테마와 배경에서 잘 보이게 맞추고, 테마색을 고르면 그대로 쓴다', () => {
  for (const base of THEMES) for (const color of [undefined, '#111111', '#ffffff']) {
    const { theme } = resolveCanvasTheme({ theme: base.id, canvas: { color } }, false);
    assert.ok(contrast(wireInk(theme), theme.canvas) >= 4.5, base.id + ' ' + color);
    assert.equal(wireInk(theme, 'theme'), theme.ink);
  }
  assert.equal(readable('#d49732', '#111111'), '#d49732');
});
