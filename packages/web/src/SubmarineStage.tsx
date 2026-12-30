import { useEffect, useRef, useState } from 'react';
import type { BoardFrame } from './Canvas.tsx';
import { ringed } from './submarineRing.ts';
import { SubmarineOverlay, type AgentCue, type GuideEvent } from './SubmarineOverlay.tsx';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';
import { wholeView } from './submarineSteps.ts';

type Spot = { x: number; y: number; width: number; height: number };
/** The lower right corner: the body of the pointer hangs down from its tip and leaves the title readable. */
export const tipOf = (box: Spot) => ({ x: box.x + box.width - 14, y: box.y + box.height - 6 });

/** The session hears of every stop from the lock itself, once. */
const heardBySession = () => {};

/** The two pointers over the board, and what the user's one points at. */
export function SubmarineStage({ frame, view, session, board, titles, groups }: {
  frame: BoardFrame; view: SubmarineView; session: SubmarineSession; board: string; titles: ReadonlyMap<string, string>; groups: ReadonlySet<string>;
}) {
  const latest = useRef(frame);
  latest.current = frame;
  const camera = useRef({ at: '', count: 0 }), last = useRef<{ x: number; y: number }>(undefined);
  // It comes to rest where it last worked, after showing that it is done.
  const [resting, rest] = useState(true), done = view.phase === 'idle' && view.tone === 'done';
  useEffect(() => {
    if (!done) return;
    rest(false);
    const timer = window.setTimeout(() => rest(true), 1300);
    return () => window.clearTimeout(timer);
  }, [done, view.turn]);

  // An answer can be about several nodes. The pointer goes from one to the next and stays on the last.
  // A card of several steps is shown in the same way, one new node after the other.
  const { shown } = view, made = shown?.nodes.filter((id) => frame.placed.has(id)) ?? [];
  const steps = view.phase === 'confirm' && view.proposal?.steps && !shown?.draft ? made : undefined, tour = steps ?? view.points;
  const [stop, visit] = useState(0), route = tour.join();
  useEffect(() => {
    visit(0);
    if (tour.length < 2) return;
    const timer = window.setInterval(() => visit((at) => Math.min(at + 1, tour.length - 1)), 900);
    return () => window.clearInterval(timer);
  }, [route]);
  // The words of now come first. After them the pointer goes to what will be saved.
  const fresh = !view.live && !view.halted && (shown?.draft ? !view.aim : view.phase === 'confirm' || view.phase === 'saving') ? steps ? steps[Math.min(stop, steps.length - 1)] : made.at(-1) : undefined;
  const id = view.halted ? undefined : fresh ?? view.points[Math.min(stop, view.points.length - 1)] ?? view.aim;

  // The preview of a talk is seen whole, with the nodes on both sides of what is new, however tall the bar gets.
  const around = view.phase === 'confirm' ? shown?.around?.filter((id) => frame.placed.has(id)).join('\n') : undefined;
  useEffect(() => {
    if (!around) return;
    const look = () => latest.current.gather(around.split('\n'));
    look();
    const bar = document.querySelector('.submarine-bar'), board = latest.current.board.current;
    const watch = new ResizeObserver(look);
    for (const part of [bar, board]) if (part) watch.observe(part);
    return () => watch.disconnect();
  }, [around, view.turn]);

  // A board that is evened out is seen whole, as with the button: while it is shown, and once it is saved.
  const whole = wholeView(view), wasWhole = useRef(false);
  useEffect(() => {
    const saved = wasWhole.current && done;
    wasWhole.current = whole || view.phase === 'saving' && wasWhole.current;
    if (!whole && !saved) return;
    latest.current.fit();
    if (!whole) return;
    const bar = document.querySelector('.submarine-bar'), watch = new ResizeObserver(() => latest.current.fit());
    if (bar) watch.observe(bar);
    return () => watch.disconnect();
  }, [whole, done, view.turn]);

  function cue(): AgentCue {
    const paused = view.phase === 'pause';
    const working = view.phase === 'working';
    const box = id ? frame.placed.get(id) : undefined;
    if (box) {
      last.current = tipOf(box);
      const labelKey = paused ? '일시 정지' : view.talk && working ? '작업 중' : fresh ? shown?.draft ? '임시' : '미리보기' : undefined;
      return { at: last.current, box, state: paused ? 'paused' : working ? 'moving' : 'pointing',
        labelKey, label: labelKey ? undefined : titles.get(id!) || undefined };
    }
    if (!last.current) {
      const area = frame.board.current?.getBoundingClientRect();
      last.current = area ? frame.toFlow({ x: area.left + area.width / 2, y: area.top + area.height * .28 }) : { x: 0, y: 0 };
    }
    return { at: last.current, state: view.halted || view.phase === 'pause' ? 'paused' : done && !resting ? 'done' :
      // It turns while it listens, and stands still when it does not.
      view.phase === 'idle' && view.mic !== 'on' ? 'pointing' : 'moving', labelKey: view.halted ? '일시 정지' : 'AI' };
  }
  function guide(event: GuideEvent) {
    const { toScreen, zoom, panning, placed } = latest.current;
    if (event.kind === 'shake') return session.shake(event.nodeId, event.start, event.end);
    if (event.kind === 'circle') {
      const scale = zoom() || 1, size = { rx: (event.rx ?? 0) / scale, ry: (event.ry ?? 0) / scale };
      return session.circle(ringed(placed, event.flow, size, (id) => groups.has(id)), event.start, event.end);
    }
    const origin = toScreen({ x: 0, y: 0 }), at = [Math.round(origin.x), Math.round(origin.y), zoom().toFixed(3)].join();
    if (at !== camera.current.at) camera.current = { at, count: camera.current.count + 1 };
    session.point({ t: event.end, board, node: event.nodeId, camera: camera.current.count, panning: panning() });
  }
  return <SubmarineOverlay board={frame.board} toScreen={frame.toScreen} toFlow={frame.toFlow} phase={view.lock} turn={view.turn} agent={cue()}
    stopButton={false} onStop={heardBySession} onGuide={guide}
    onArrive={(turn) => { if (id && !around) latest.current.reveal(id); session.arrived(String(turn)); }} />;
}
