/// <reference types="node" />
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { contrast, mix } from '@aflow/core';
import { IssueBadge, issueLabels } from './IssueBadge.tsx';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDiscussionFit, DiscussionContext, DiscussionMarker, markerActions, type Discussion, type Marker } from './canvasDiscussion.tsx';

const root = { id: 'root', parent: null };
const branch = { id: 'branch', parent: root.id };
const leaf = { id: 'leaf', parent: branch.id };
const old = { id: 'elsewhere', parent: null };
const before = [root, old];
const after = [...before, branch, leaf];
const result: Discussion = {
  markers: new Map([[leaf.id, { kind: 'risk', comment: '가상 점검' }]]),
  onPick: () => {}, fitKey: 'turn-1', fitNodeIds: [branch.id, leaf.id],
};

test('표시한 노드에만 여섯 상태의 글자와 접근 가능한 버튼을 표시한다', () => {
  function render(id: string, marker: Marker) {
    const value = { ...result, markers: new Map([[leaf.id, marker]]) };
    return renderToStaticMarkup(createElement(DiscussionContext.Provider, { value },
      createElement(DiscussionMarker, { id, title: '가상 단계', portGap: 88 })));
  }
  assert.equal(render(root.id, { kind: 'risk', comment: '' }), '');
  for (const [kind, decision, label] of [
    ['question', undefined, '질문'], ['risk', undefined, '점검'], ['alternative', undefined, '다른 안'],
    ['discussion', undefined, '함께 고민'], ['risk', 'keep', '원안 유지'], ['question', 'discuss', '논의 중'],
  ] as const) {
    const html = render(leaf.id, { kind, decision, comment: '가상 점검' });
    assert.ok(html.includes('data-issue="' + (decision ?? kind) + '"'));
    assert.ok(html.includes('</svg>' + label + '</span></button>'));
    assert.ok(html.includes('aria-description="가상 점검"'));
    assert.ok(html.includes('nodrag nopan') && html.includes('aria-label="' + label + ' · 가상 단계"'));
  }
});

test('공통 배지는 버튼을 만들지 않고 상태마다 다른 아이콘과 한글을 표시한다', () => {
  const icons = new Set<string>();
  for (const kind of Object.keys(issueLabels) as (keyof typeof issueLabels)[]) {
    const html = renderToStaticMarkup(createElement(IssueBadge, { kind }));
    assert.ok(html.startsWith('<span') && html.includes('data-issue="' + kind + '"'));
    assert.doesNotMatch(html, /<button|tabindex/i);
    const icon = html.match(/<svg.*?<\/svg>/)?.[0];
    assert.ok(icon && icon.includes('aria-hidden="true"'));
    icons.add(icon);
    assert.ok(html.endsWith(issueLabels[kind] + '</span>'));
  }
  assert.equal(icons.size, 6);
});

test('밝고 어두운 배지에서 여섯 색이 다르고 강조해도 글자 대비는 4.5 이상이다', () => {
  const css = readFileSync(new URL('./issueBadge.css', import.meta.url), 'utf8');
  const colors = [new Set<string>(), new Set<string>()];
  for (const kind of Object.keys(issueLabels)) {
    const rule = css.split('[data-issue="' + kind + '"],')[1]?.split('}')[0];
    const pair = rule?.match(/--issue-color:\s*light-dark\((#\w+),\s*(#\w+)\)/);
    assert.ok(pair, kind);
    for (const [index, paper] of ['#ffffff', '#202024'].entries()) {
      const ink = pair[index + 1];
      colors[index].add(ink);
      for (const tint of [0.06, 0.11]) {
        assert.ok(contrast(ink, mix(paper, ink, tint)) >= 4.5, kind + ' ' + paper);
      }
    }
  }
  for (const palette of colors) assert.equal(palette.size, 6);
});

test('가로 포트와 세로 포트는 확대 기준점이 다르고 좁은 세로 포트는 아래로 피한다', () => {
  const render = (portGap?: number) => renderToStaticMarkup(createElement(DiscussionContext.Provider, { value: result },
    createElement(DiscussionMarker, { id: leaf.id, title: '가상 단계', portGap })));
  assert.match(render(), /right:11px;transform-origin:right/);
  assert.match(render(88), /left:max\(50%, calc\(100% - 77px\)\);transform-origin:left/);
  assert.match(render(32), /top:calc\(100% \+ 11px\);bottom:auto;transform-origin:right top/);
});

test('문서와 응답의 도착 순서와 무관하게 새 구조와 기준 노드만 한 번 맞춘다', () => {
  for (const docFirst of [true, false]) {
    const fit = createDiscussionFit();
    assert.equal(fit(before, undefined, false), undefined);
    assert.equal(fit(docFirst ? after : before, docFirst ? undefined : result, false), undefined);
    assert.deepEqual(fit(after, result, false, 'root'), new Set(['root', 'branch', 'leaf']));
    assert.equal(fit(after, result, false), undefined);
    assert.equal(fit(after, undefined, false), undefined);
    assert.equal(fit(after, result, false), undefined);
  }
});

test('첫 화면과 새로고침, 편집 중이나 다른 곳을 선택한 경우 나중에도 이동하지 않는다', () => {
  for (const mode of ['initial', 'refresh', 'busy', 'selection']) {
    const fit = createDiscussionFit();
    if (mode !== 'initial') fit(mode === 'refresh' ? after : before, undefined, false);
    assert.equal(fit(after, result, mode === 'busy', mode === 'selection' ? old.id : undefined), undefined);
    assert.equal(fit(after, result, false), undefined);
  }
});

test('포인터와 키보드 입력이 캔버스로 전파되지 않고 클릭만 해당 노드를 전달한다', () => {
  const picked: string[] = [];
  const actions = markerActions(leaf.id, id => picked.push(id));
  for (const [name, handler] of Object.entries(actions)) {
    let stopped = false, prevented = false;
    handler({ stopPropagation() { stopped = true; }, preventDefault() { prevented = true; } });
    assert.ok(stopped, name);
    assert.equal(prevented, name === 'onPointerDown');
  }
  assert.deepEqual(picked, [leaf.id]);
});

test('표시 없는 새 구조도 문서가 도착한 뒤 한 번 맞춘다', () => {
  const fit = createDiscussionFit();
  const pending = { ...result, markers: new Map() };
  fit(before, undefined, false, root.id);
  assert.equal(fit(before, pending, false), undefined);
  assert.deepEqual(fit(after, pending, false), new Set(['root', 'branch', 'leaf']));
  assert.equal(fit(after, pending, false), undefined);
});

test('이전 구조의 마커가 남은 동안 새 결과가 먼저 와도 다음 구조만 맞춘다', () => {
  const fit = createDiscussionFit();
  fit(after, result, false);
  fit(after, result, false, 'leaf');
  const next = { ...result, fitKey: 'turn-2', fitNodeIds: ['second'] };
  assert.equal(fit(after, next, false, 'leaf'), undefined);
  const expanded = [...after, { id: 'second', parent: 'leaf' }];
  assert.deepEqual(fit(expanded, next, false, 'leaf'), new Set(['second', 'leaf']));
  assert.equal(fit(expanded, next, false, 'leaf'), undefined);
});

test('늦게 불러온 마커 없는 과거 구조가 다음 수동 추가를 따라가지 않는다', () => {
  const fit = createDiscussionFit();
  fit(before, undefined, false);
  const history = { ...result, markers: new Map(), fitNodeIds: [old.id] };
  assert.equal(fit(before, history, false), undefined);
  assert.equal(fit(after, history, false), undefined);
});

for (const previousMarker of [false, true]) {
  test((previousMarker ? '기존 마커' : '빈 마커') + '에서 대기 중 추가한 수동 가지를 건너뛰고 완전한 구조만 맞춘다', () => {
    const fit = createDiscussionFit();
    const manual = { id: 'manual', parent: root.id };
    const waiting = [...before, manual];
    const markers: Discussion['markers'] = new Map();
    if (previousMarker) markers.set(old.id, { kind: 'question', comment: '이전 질문' });
    const plan = { ...result, markers, fitNodeIds: [branch.id, leaf.id] };
    fit(before, undefined, false, root.id);
    fit(waiting, undefined, false, root.id);
    assert.equal(fit(waiting, plan, false, root.id), undefined);
    assert.equal(fit([...waiting, branch], plan, false, root.id), undefined);
    const completed = [...waiting, branch, leaf, { id: 'other', parent: old.id }];
    assert.deepEqual(fit(completed, plan, false, root.id), new Set([root.id, branch.id, leaf.id]));
    assert.equal(fit(completed, plan, false, root.id), undefined);
  });
}

test('재접속 직후 기존 구조의 응답이 늦어져도 수동 추가로 화면을 옮기지 않는다', () => {
  const plan = { ...result, markers: new Map(), fitNodeIds: [branch.id, leaf.id] };
  for (const initial of [plan, undefined]) {
    const fit = createDiscussionFit();
    assert.equal(fit(after, initial, false), undefined);
    const edited = [...after, { id: 'manual', parent: root.id }];
    assert.equal(fit(edited, plan, false), undefined);
    assert.equal(fit(edited, plan, false), undefined);
  }
});

test('배치 ID가 없거나 비어 있으면 마커나 수동 추가에서 구조를 추정하지 않는다', () => {
  const fit = createDiscussionFit();
  fit(before, undefined, false);
  assert.equal(fit(after, { ...result, fitNodeIds: undefined }, false), undefined);
  assert.equal(fit(after, { ...result, fitNodeIds: [] }, false), undefined);
  assert.deepEqual(fit(after, result, false), new Set([root.id, branch.id, leaf.id]));
});
