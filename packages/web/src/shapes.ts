import type { NodeShape } from '@aflow/core';

/**
 * SVG path for a node shape inside a w×h box. Every shape fills the box so text and ports share one frame.
 * Paths sit on a small inset so a 2px border stays inside the box.
 */
export function shapePath(shape: NodeShape, w: number, h: number, inset = 1): string {
  const x0 = inset, y0 = inset, x1 = w - inset, y1 = h - inset;
  const W = x1 - x0, H = y1 - y0;
  const r = (radius: number) => Math.max(0, Math.min(radius, W / 2, H / 2));
  const P = (...parts: (string | number)[]) => parts.join(' ');
  const rounded = (radius: number) => {
    const k = r(radius);
    return P('M', x0 + k, y0, 'H', x1 - k, 'A', k, k, 0, 0, 1, x1, y0 + k, 'V', y1 - k, 'A', k, k, 0, 0, 1, x1 - k, y1,
      'H', x0 + k, 'A', k, k, 0, 0, 1, x0, y1 - k, 'V', y0 + k, 'A', k, k, 0, 0, 1, x0 + k, y0, 'Z');
  };
  switch (shape) {
    case 'rect': return rounded(3);
    case 'rounded': return rounded(10);
    case 'pill': return rounded(H / 2);
    case 'circle': {
      const rx = W / 2, ry = H / 2, cx = x0 + rx, cy = y0 + ry;
      return P('M', cx - rx, cy, 'A', rx, ry, 0, 1, 0, cx + rx, cy, 'A', rx, ry, 0, 1, 0, cx - rx, cy, 'Z');
    }
    case 'diamond': return P('M', x0 + W / 2, y0, 'L', x1, y0 + H / 2, 'L', x0 + W / 2, y1, 'L', x0, y0 + H / 2, 'Z');
    case 'hexagon': {
      const k = Math.min(H * 0.42, W * 0.2);
      return P('M', x0 + k, y0, 'H', x1 - k, 'L', x1, y0 + H / 2, 'L', x1 - k, y1, 'H', x0 + k, 'L', x0, y0 + H / 2, 'Z');
    }
    case 'parallelogram': {
      const k = Math.min(H * 0.36, W * 0.16);
      return P('M', x0 + k, y0, 'H', x1, 'L', x1 - k, y1, 'H', x0, 'Z');
    }
    case 'memo': {
      const fold = Math.min(W * .2, H * .27);
      return P('M',x0+4,y0,'H',x1-fold,'L',x1,y0+fold,'V',y1-4,'Q',x1,y1,x1-4,y1,
        'H',x0+4,'Q',x0,y1,x0,y1-4,'V',y0+4,'Q',x0,y0,x0+4,y0,'Z');
    }
    case 'bubble': {
      // Keep the bottom centre on the outline for vertical connectors.
      const a = r(16), tip = Math.min(9,H*.16), y = y1-tip;
      return P('M', x0+a,y0,'H',x1-a,'Q',x1,y0,x1,y0+a,'V',y-a,'Q',x1,y,x1-a,y,
        'H',x0+W*.57,'L',x0+W*.50,y1,'L',x0+W*.45,y,'H',x0+a,'Q',x0,y,x0,y-a,
        'V',y0+a,'Q',x0,y0,x0+a,y0,'Z');
    }
    case 'document': {
      const wave = Math.min(9, H * 0.14);
      return P('M', x0 + 4, y0, 'H', x1 - 4, 'Q', x1, y0, x1, y0 + 4, 'V', y1 - wave,
        'C', x0 + W * 0.75, y1 - wave * 2.6, x0 + W * 0.25, y1 + wave * 0.6, x0, y1 - wave, 'V', y0 + 4, 'Q', x0, y0, x0 + 4, y0, 'Z');
    }
    case 'cylinder': {
      const ry = Math.min(9, H * 0.14);
      return P('M', x0, y0 + ry, 'A', W / 2, ry, 0, 0, 1, x1, y0 + ry, 'V', y1 - ry, 'A', W / 2, ry, 0, 0, 1, x0, y1 - ry, 'Z');
    }
  }
}

/** Inset detail drawn over the fill. */
export function shapeDetail(shape: NodeShape, w: number, h: number, inset = 1): string | null {
  if (shape === 'memo') {
    const x = w - inset, fold = Math.min((w-2*inset)*.2, (h-2*inset)*.27);
    return ['M',x-fold,inset,'V',inset+fold,'H',x].join(' ');
  }
  if (shape !== 'cylinder') return null;
  const x0 = inset, x1 = w - inset, ry = Math.min(9, (h - 2 * inset) * 0.14), y = inset + ry;
  return ['M', x0, y, 'A', (x1 - x0) / 2, ry, 0, 0, 0, x1, y].join(' ');
}

/** Text area inside a shape, as insets from the box edges. Pointed and slanted shapes keep text off their tips. */
export function shapeInsets(shape: NodeShape, w: number, h: number) {
  switch (shape) {
    case 'diamond': return { x: w * 0.2, y: h * 0.16 };
    case 'hexagon': return { x: Math.min(h * 0.42, w * 0.2) + 4, y: 6 };
    case 'parallelogram': return { x: Math.min(h * 0.36, w * 0.16) + 8, y: 6 };
    case 'circle': return { x: w * 0.15, y: h * 0.15 };
    case 'cylinder': return { x: 12, y: Math.min(9, h * 0.14) * 2 };
    case 'document': return { x: 12, y: 4 };
    case 'memo': return { x: Math.min(22, w*.2), y: 7 };
    case 'bubble': return { x: 14, y: 10 };
    case 'pill': return { x: Math.min(h / 2.6, 24), y: 6 };
    default: return { x: 12, y: 6 };
  }
}

/** Logic-gate outline in the distinctive shape of ANSI/IEEE 91, pointing right, inside a w×h box. */
export function gatePath(kind: 'or' | 'and', w: number, h: number, inset = 1.5): string {
  const x0 = inset, y0 = inset, x1 = w - inset, y1 = h - inset, H = y1 - y0, cy = y0 + H / 2, W = x1 - x0;
  if (kind === 'and') {
    const flat = x0 + W - H / 2;
    return ['M', x0, y0, 'H', flat, 'A', H / 2, H / 2, 0, 0, 1, flat, y1, 'H', x0, 'Z'].join(' ');
  }
  const back = W * 0.22;
  return ['M', x0, y0, 'Q', x0 + W * 0.62, y0, x1, cy, 'Q', x0 + W * 0.62, y1, x0, y1, 'Q', x0 + back, cy, x0, y0, 'Z'].join(' ');
}

/**
 * How far the outline sits inside the box at a point along one side, so a socket lands on the real edge of a slanted
 * or round shape. along is the position on that side (y for left and right, x for top and bottom).
 */
export function outlineInset(shape: NodeShape, side: 'left' | 'right' | 'top' | 'bottom', along: number, w: number, h: number): number {
  const horizontal = side === 'left' || side === 'right';
  const span = horizontal ? h : w, depth = horizontal ? w : h;
  const t = Math.min(1, Math.abs(along - span / 2) / (span / 2));
  switch (shape) {
    case 'bubble': {
      if (side !== 'bottom') return 0;
      return Math.min(9,h*.16)*Math.min(1,Math.abs(along/w-.5)/(along < w / 2 ? .05 : .07));
    }
    case 'memo': {
      const fold=Math.min(w*.2,h*.27);
      return Math.max(0,side==='right'?fold-along:side==='top'?along-w+fold:0);
    }
    case 'diamond': return (depth / 2) * t;
    case 'circle': return (depth / 2) * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
    case 'hexagon': return horizontal ? Math.min(h * 0.42, w * 0.2) * t : 0;
    case 'pill': {
      if (!horizontal) return 0;
      const r = h / 2;
      return r - Math.sqrt(Math.max(0, r * r - (along - r) ** 2));
    }
    case 'parallelogram': {
      if (!horizontal) return 0;
      const k = Math.min(h * 0.36, w * 0.16);
      return side === 'right' ? k * (along / h) : k * (1 - along / h);
    }
    default: return 0;
  }
}
