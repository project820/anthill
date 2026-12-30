import type { BrainGraph, BrainLink, BrainStep } from '@aflow/core';

export const graphLimits = { parts: 16, steps: 16, links: 24, actor: 24, title: 48, label: 24 } as const;

function fields(value: unknown, size: number): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === size;
}

function index(value: unknown, count: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count;
}

function short(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && /[^\s\p{Cf}]/u.test(value)
    && !/[\x00-\x1f\x7f]/.test(value);
}

// 일부 단계를 지우면 링크의 인덱스가 다른 단계를 가리킬 수 있어 그래프만 통째로 제외한다.
export function checkedGraph(value: unknown, count: number): BrainGraph | undefined {
  return parseGraph(value, count, false);
}

// 새 응답에만 적용한다. 저장된 단계 번호는 대화와 포트가 참조하므로 재배열하지 않는다.
export function generatedGraph(value: unknown, count: number): BrainGraph | undefined {
  return parseGraph(value, count, true);
}

function parseGraph(value: unknown, count: number, generated: boolean): BrainGraph | undefined {
  if (!Number.isSafeInteger(count) || count < 1 || count > graphLimits.parts || !fields(value, 2)) return;
  function display(value: unknown) {
    return generated && typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').trim() : value;
  }
  const { steps, links } = value;
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > graphLimits.steps ||
    !Array.isArray(links) || !links.length || links.length > graphLimits.links || links.length > steps.length * (steps.length - 1)) return;

  const checkedSteps: BrainStep[] = [];
  for (const step of steps) {
    if (!fields(step, 3)) return;
    const actor = display(step.actor), title = display(step.title), parts = step.parts;
    if (!short(actor, graphLimits.actor) || !short(title, graphLimits.title) || !Array.isArray(parts) || !parts.length ||
      parts.length > count || new Set(parts).size !== parts.length) return;
    for (const part of parts) if (!index(part, count)) return;
    if (checkedSteps.some(s => s.actor === actor.trim() && s.title === title.trim())) return;
    checkedSteps.push({ actor: actor.trim(), title: title.trim(), parts: [...parts] });
  }

  const checkedLinks: BrainLink[] = [];
  const used = new Set<number>();
  const next = steps.map(() => new Set<number>());
  for (const link of links) {
    if (!fields(link, 4)) return;
    const { from, to, basis } = link;
    const label = display(link.label);
    if (!index(from, steps.length) || !index(to, steps.length) || !index(basis, count) ||
      from === to || next[from].has(to) || !short(label, graphLimits.label)) return;
    next[from].add(to);
    used.add(from).add(to);
    checkedLinks.push({ from, to, label: label.trim(), basis });
  }
  if (used.size !== steps.length) return;
  // 순환 안에서는 기존 순서를 유지한다. 순환 밖의 선행 관계만 배열 순서를 제약한다.
  const reachable = next.map(outgoing => {
    const seen = new Set(outgoing);
    for (const i of seen) for (const j of next[i]) seen.add(j);
    return seen;
  });
  const forward = checkedLinks.filter(({ from, to }) => !reachable[to].has(from));
  if (forward.every(({ from, to }) => from < to)) return { steps: checkedSteps, links: checkedLinks };
  if (!generated) return;

  // 다른 순환으로 들어가는 간선이 있으면 순환 전체를 선행 단계 뒤에 둔다.
  const remaining = new Set(checkedSteps.keys());
  const order: number[] = [];
  while (remaining.size) {
    const first = [...remaining].find(i => ![...remaining].some(j => reachable[j].has(i) && !reachable[i].has(j)));
    if (first === undefined) return;
    remaining.delete(first);
    order.push(first);
  }
  // 링크 순서와 원문 파트 번호는 그대로 두고 양 끝을 같은 순열로 치환한다.
  const positions = order.map((_, i) => order.indexOf(i));
  return {
    steps: order.map(i => checkedSteps[i]),
    links: checkedLinks.map(link => ({ ...link, from: positions[link.from], to: positions[link.to] })),
  };
}
