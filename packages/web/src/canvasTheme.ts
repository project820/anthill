import { useMemo, useSyncExternalStore } from 'react';
import { contrast, getTheme, luminance, mix, skinOf, type Flow, type Theme } from '@aflow/core';

type Appearance = Pick<Flow, 'theme' | 'canvas'>;

// A saved 'signal' is an explicit choice even though it is also the default palette.
export function followsSystem(flow: Appearance) {
  return flow.theme == null && flow.canvas?.color == null;
}

export function systemAppearance(flow: Appearance) {
  const canvas = { ...flow.canvas };
  delete canvas.color;
  return { theme: null, canvas: Object.keys(canvas).length ? canvas : null };
}

export function resolveCanvasTheme(flow: Appearance, prefersDark: boolean) {
  const base = getTheme(flow.theme);
  const board = skinOf(flow.canvas)?.canvas;
  const canvas = flow.canvas?.color ?? board?.[(followsSystem(flow) ? prefersDark : base.dark) ? 'dark' : 'light'] ?? (followsSystem(flow) && prefersDark ? getTheme('slate').canvas : base.canvas);
  const dark = luminance(canvas) < 0.18;
  const ratio = contrast(canvas, base.ink);
  const fallback = contrast(canvas, '#ffffff') >= 4.5 ? '#ffffff' : '#000000';
  const lightLine = '#c3d1e2';
  const ink = ratio >= 3 ? base.ink
    : dark && contrast(canvas, lightLine) >= 4.5 ? lightLine : fallback;
  const theme: Theme = { ...base, canvas, dark, ink };
  return { theme, labelInk: ratio >= 4.5 ? base.ink : fallback };
}

/** The color, moved toward black or white only as far as it takes to stand out from the canvas. */
export function readable(color: string, canvas: string, ratio = 4.5) {
  const pole = luminance(canvas) < 0.18 ? '#ffffff' : '#000000';
  for (let k = 0; k < 1; k += 0.08) {
    const next = mix(color, pole, k);
    if (contrast(next, canvas) >= ratio) return next;
  }
  return pole;
}

export type WireColors = NonNullable<NonNullable<Flow['canvas']>['wires']>;
/** What a line without a color of its own is drawn in. The theme's own ink can be too close to the canvas for a thin line. */
export const wireInk = (theme: Theme, colors: WireColors = 'auto') => colors === 'theme' ? theme.ink : readable(theme.ink, theme.canvas);

export function schemeSource(media?: Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>) {
  return {
    subscribe(notify: () => void) {
      media?.addEventListener('change', notify);
      return () => media?.removeEventListener('change', notify);
    },
    snapshot: () => media?.matches ?? false,
  };
}

export function useCanvasTheme({ theme, canvas }: Appearance) {
  const automatic = followsSystem({ theme, canvas });
  const source = useMemo(() => schemeSource(automatic && typeof window !== 'undefined'
    ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined), [automatic]);
  const dark = useSyncExternalStore(source.subscribe, source.snapshot, () => false);
  const color = canvas?.color, skin = canvas?.skin;
  return useMemo(() => resolveCanvasTheme({ theme, canvas: { color, skin } }, dark), [theme, color, skin, dark]);
}
