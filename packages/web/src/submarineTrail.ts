import type { Pointing, PointerSample } from './submarineTurn.ts';

/** Speech and pointing rarely start together: a hand comes earlier, or a little later. */
const EARLY = 2500, LATE = 1500;
const KEPT = 90_000, STEP = 32, TYPED = 20_000;

/** Where the wand has been. It lives in this window's memory only and is dropped with the session. */
export function createTrail(read: (samples: PointerSample[]) => Pointing[]) {
  let samples: PointerSample[] = [], circles: Pointing[] = [], picked: Pointing | undefined;
  const within = (from: number, to: number) => ({
    hovers: read(samples.filter((s) => s.t >= from && s.t <= to)), circles: circles.filter((c) => c.to >= from && c.from <= to),
  });
  return {
    move(sample: PointerSample) {
      const last = samples.at(-1);
      // Moves inside the same node come many times a second. A change of node is always kept.
      if (last && last.node === sample.node && last.camera === sample.camera && !!last.panning === !!sample.panning && sample.t - last.t < STEP) return;
      samples.push(sample);
      if (samples.length % 256 === 0) {
        samples = samples.filter((s) => s.t > sample.t - KEPT);
        circles = circles.filter((c) => c.to > sample.t - KEPT);
      }
    },
    circle(found: Pointing) { circles.push(found); },
    select(board: string, node: string | null, t: number) { picked = node ? { kind: 'select', board, from: t, to: t, nodes: [node] } : undefined; },
    spoken(from: number, to: number): Pointing[] {
      const found = within(from - EARLY, to + LATE), fresh = picked && picked.from >= from - EARLY && picked.from <= to + LATE;
      const pointed = [...found.hovers, ...found.circles, ...(fresh ? [picked!] : [])];
      // A node that is still picked is still meant, however long ago it was clicked.
      return pointed.length || !picked ? pointed.sort((a, b) => a.from - b.from) : [{ ...picked, to: Math.max(picked.to, to) }];
    },
    typed(now: number): Pointing[] {
      const found = within(now - TYPED, now), rings = found.circles.filter((c) => !picked || c.from > picked.from);
      if (rings.length) return rings;
      if (picked) return [picked];
      const last = found.hovers.at(-1);
      return last ? [last] : [];
    },
    size: () => samples.length,
    clear() { samples = []; circles = []; picked = undefined; },
  };
}
export type Trail = ReturnType<typeof createTrail>;
