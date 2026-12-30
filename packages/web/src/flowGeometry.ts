import {Position} from '@xyflow/react';

const vectors: Record<Position, [number, number]> = {
  [Position.Left]: [-1, 0], [Position.Right]: [1, 0], [Position.Top]: [0, -1], [Position.Bottom]: [0, 1],
};

/** Always a curve: a cubic whose handles leave each socket along its direction. Parallel lines fan out; loops arc over the node. */
export function curve(sx: number, sy: number, sp: Position, tx: number, ty: number, tp: Position, parallel: number, loop: boolean, maxReach = Infinity) {
  const [ax, ay] = vectors[sp], [bx, by] = vectors[tp];
  const span = ay !== 0 ? (ty - sy) * ay : (tx - sx) * ax;
  const distance = Math.hypot(tx - sx, ty - sy);
  const backward = (ax !== 0 && Math.sign(tx - sx) !== ax) || (ay !== 0 && Math.sign(ty - sy) !== ay);
  let reach = Math.max(48, Math.min(distance * 0.5, 220));
  if (backward) reach = Math.max(96, Math.min(distance * 0.6, 260));
  // A wide fan can be much longer across the ranks than along them.
  // Bound the handles by forward travel so the curve never doubles back.
  reach = Math.min(reach, maxReach, !loop&&span>0&&ax===-bx&&ay===-by ? span*.49 : Infinity);
  const fan = parallel ? (parallel % 2 ? 1 : -1) * Math.ceil(parallel / 2) * 26 : 0;
  const px = ay !== 0 ? fan : 0, py = ax !== 0 ? fan : 0;
  let c1 = { x: sx + ax * reach + px, y: sy + ay * reach + py };
  let c2 = { x: tx + bx * reach + px, y: ty + by * reach + py };
  if (loop) {
    const lift = 96 + parallel * 20;
    c1 = { x: sx + ax * 88 - ay * lift, y: sy + ay * 88 - ax * lift };
    c2 = { x: tx + bx * 88 - by * lift, y: ty + by * 88 - bx * lift };
  }
  const d = 'M ' + sx + ' ' + sy + ' C ' + c1.x + ' ' + c1.y + ' ' + c2.x + ' ' + c2.y + ' ' + tx + ' ' + ty;
  const mid = { x: (sx + 3 * c1.x + 3 * c2.x + tx) / 8, y: (sy + 3 * c1.y + 3 * c2.y + ty) / 8 };
  return { d, mid };
}

export {rounded,type Pair} from '@aflow/core';
