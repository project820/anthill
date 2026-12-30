// 색 테마 30종과 외형 계산 도우미. 서버·웹·MCP가 같은 값을 쓴다.
// 규칙: 파스텔(밝고 채도 높은 옅은 색)과 보라 계열은 노드 색으로 쓰지 않는다. 글자 대비는 4.5:1 이상.
import type { EdgeStyle, FlowEdge, FlowNode, Flow, NodeKind, NodeShape, NodeStyle, ShadowLevel } from './types.ts';

export type ThemeGroup = 'light' | 'dark' | 'library';

/** 노드 종류별 기본색을 만드는 역할 색 */
export interface ThemeRoles {
  primary: string;   // agent, group
  secondary: string; // task
  positive: string;  // start
  warning: string;   // decision
  danger: string;    // approval
  dark: string;      // end, gate
  neutral: string;   // note
}

export interface Theme {
  id: string;
  name: string;
  group: ThemeGroup;
  /** 외부 팔레트 출처(차용 테마) */
  source?: string;
  /** 캔버스가 어두우면 true */
  dark: boolean;
  canvas: string;
  grid: 'none' | 'dots' | 'lines';
  /** 기본 선 색 */
  ink: string;
  edge_width: number;
  shape: NodeShape;
  /** 기본 테두리. 'none'이면 테두리 없음 */
  border: string;
  border_width: number;
  roles: ThemeRoles;
  /** 종류별 색을 직접 지정할 때 */
  kinds?: Partial<Record<NodeKind, string>>;
  /** 모든 노드 글자색을 고정할 때(예: 터미널) */
  node_text?: string;
  /** 색 고르기 견본 12개 */
  palette: string[];
}

const W = '#ffffff', K = '#111111';

function theme(t: Omit<Theme, 'grid' | 'edge_width' | 'shape' | 'border' | 'border_width' | 'palette'> &
  Partial<Pick<Theme, 'grid' | 'edge_width' | 'shape' | 'border' | 'border_width' | 'palette'>>): Theme {
  const r = t.roles;
  return {
    grid: 'none', edge_width: 3, shape: 'rounded', border: 'none', border_width: 0,
    palette: [r.primary, r.secondary, r.positive, r.warning, r.danger, r.dark, r.neutral, t.ink, K, '#4b5563', '#9ca3af', W],
    ...t,
  };
}

export const THEMES: Theme[] = [
  // ---------------- 밝은 테마 10 ----------------
  theme({ id: 'signal', name: '신호등', group: 'light', dark: false, canvas: '#ffffff', ink: '#0b2545', shape: 'rect',
    roles: { primary: '#003566', secondary: '#3d5a73', positive: '#6acc1a', warning: '#ffd60a', danger: '#d00000', dark: '#001d3d', neutral: '#e6e6e6' } }),
  theme({ id: 'paper', name: '종이', group: 'light', dark: false, canvas: '#ffffff', ink: '#111111', border: '#111111', border_width: 2,
    roles: { primary: '#ffffff', secondary: '#ffffff', positive: '#111111', warning: '#ffffff', danger: '#111111', dark: '#111111', neutral: '#eeeeee' } }),
  theme({ id: 'ocean', name: '바다', group: 'light', dark: false, canvas: '#ffffff', ink: '#005087',
    roles: { primary: '#0077cc', secondary: '#005087', positive: '#00a0b0', warning: '#ffb000', danger: '#c8102e', dark: '#003254', neutral: '#e4e8eb' } }),
  theme({ id: 'citrus', name: '시트러스', group: 'light', dark: false, canvas: '#ffffff', ink: '#2b2d2f', border: '#111111', border_width: 2,
    roles: { primary: '#2ec4b6', secondary: '#1f2933', positive: '#ff9f1c', warning: '#ffbf1f', danger: '#e71d36', dark: '#1f2933', neutral: '#ebebeb' } }),
  theme({ id: 'drafting', name: '제도판', group: 'light', dark: false, canvas: '#f4f5f7', ink: '#1d3557', grid: 'lines', shape: 'rect',
    roles: { primary: '#1d3557', secondary: '#457b9d', positive: '#2a9d8f', warning: '#e9c46a', danger: '#e63946', dark: '#0d1b2a', neutral: '#dfe3e8' } }),
  theme({ id: 'graphite', name: '흑연', group: 'light', dark: false, canvas: '#fafafa', ink: '#3a3a3a',
    roles: { primary: '#2b2b2b', secondary: '#555555', positive: '#3f7d20', warning: '#e85d04', danger: '#b3001b', dark: '#111111', neutral: '#e5e5e5' } }),
  theme({ id: 'forest', name: '숲', group: 'light', dark: false, canvas: '#ffffff', ink: '#1b4332',
    roles: { primary: '#2d6a4f', secondary: '#1b4332', positive: '#52b788', warning: '#dda15e', danger: '#bc4749', dark: '#081c15', neutral: '#e3e7e4' } }),
  theme({ id: 'terracotta', name: '테라코타', group: 'light', dark: false, canvas: '#fffdf8', ink: '#293241',
    roles: { primary: '#3d5a80', secondary: '#293241', positive: '#5b8c3a', warning: '#e0a100', danger: '#9c3d22', dark: '#1d232d', neutral: '#ebe6de' } }),
  theme({ id: 'newsprint', name: '신문', group: 'light', dark: false, canvas: '#f3f1ea', ink: '#1a1a1a', shape: 'rect',
    roles: { primary: '#003049', secondary: '#1a1a1a', positive: '#386641', warning: '#f77f00', danger: '#c1121f', dark: '#0b0b0b', neutral: '#e2ded3' } }),
  theme({ id: 'contrast', name: '고대비', group: 'light', dark: false, canvas: '#ffffff', ink: '#000000', border: '#000000', border_width: 2, shape: 'rect',
    roles: { primary: '#0033cc', secondary: '#000000', positive: '#006400', warning: '#ff8c00', danger: '#b00020', dark: '#000000', neutral: '#e8e8e8' } }),

  // ---------------- 어두운 테마 10 ----------------
  theme({ id: 'slate', name: '슬레이트', group: 'dark', dark: true, canvas: '#1e1e20', ink: '#8a8f98',
    roles: { primary: '#1f4e79', secondary: '#3a3f47', positive: '#2e6b30', warning: '#b8860b', danger: '#8c2f2f', dark: '#0f0f10', neutral: '#2c2c2f' } }),
  theme({ id: 'noctum', name: '녹턴', group: 'dark', dark: true, canvas: '#000000', ink: '#6b6b6b',
    roles: { primary: '#0b3d5c', secondary: '#2b2b2b', positive: '#0e5a2a', warning: '#6b5b0b', danger: '#6e1a1a', dark: '#1a1a1a', neutral: '#222222' } }),
  theme({ id: 'amber', name: '앰버', group: 'dark', dark: true, canvas: '#161616', ink: '#a8a8a8',
    roles: { primary: '#ff832b', secondary: '#393939', positive: '#24a148', warning: '#f1c21b', danger: '#da1e28', dark: '#262626', neutral: '#2a2a2a' } }),
  theme({ id: 'lagoon', name: '석호', group: 'dark', dark: true, canvas: '#1b2424', ink: '#2dbf8f',
    roles: { primary: '#0c4431', secondary: '#0c2d44', positive: '#3fffbe', warning: '#e0b84f', danger: '#c23b3b', dark: '#0b1515', neutral: '#263232' } }),
  theme({ id: 'furnace', name: '용광로', group: 'dark', dark: true, canvas: '#1a1a1a', ink: '#cc3031',
    roles: { primary: '#590f11', secondary: '#593e16', positive: '#ffae3d', warning: '#ffae3d', danger: '#ff3b3e', dark: '#0d0d0d', neutral: '#2a2222' },
    kinds: { start: '#ff3b3e' } }),
  theme({ id: 'harbor', name: '항구', group: 'dark', dark: true, canvas: '#14213d', ink: '#e5e5e5', shape: 'rect',
    roles: { primary: '#005493', secondary: '#e5e5e5', positive: '#4aa47a', warning: '#fca311', danger: '#d62828', dark: '#0b1424', neutral: '#223355' } }),
  theme({ id: 'terminal', name: '터미널', group: 'dark', dark: true, canvas: '#0b130b', ink: '#39d353', shape: 'rect', border: '#39d353', border_width: 2,
    node_text: '#39d353',
    roles: { primary: '#0f2a12', secondary: '#0f2a12', positive: '#0f2a12', warning: '#0f2a12', danger: '#0f2a12', dark: '#0f2a12', neutral: '#0f2a12' } }),
  theme({ id: 'dusk', name: '해질녘', group: 'dark', dark: true, canvas: '#212121', ink: '#d49732',
    roles: { primary: '#ffb73b', secondary: '#3a3a3a', positive: '#73fa79', warning: '#ffd166', danger: '#ef476f', dark: '#121212', neutral: '#303030' } }),
  theme({ id: 'steel', name: '강철', group: 'dark', dark: true, canvas: '#22272e', ink: '#768390',
    roles: { primary: '#316dca', secondary: '#444c56', positive: '#347d39', warning: '#c69026', danger: '#c93c37', dark: '#1c2128', neutral: '#2d333b' } }),
  theme({ id: 'oxide', name: '산화철', group: 'dark', dark: true, canvas: '#191714', ink: '#b0a999',
    roles: { primary: '#3c6e71', secondary: '#4b4b4b', positive: '#6a8d3a', warning: '#d9a441', danger: '#8a3324', dark: '#0f0e0c', neutral: '#2a2622' } }),

  // ---------------- 외부 팔레트 차용 10 ----------------
  theme({ id: 'okabe-ito', name: 'Okabe-Ito', group: 'library', dark: false, source: 'Okabe & Ito (2008), Color Universal Design', canvas: '#ffffff', ink: '#000000',
    roles: { primary: '#0072b2', secondary: '#000000', positive: '#009e73', warning: '#e69f00', danger: '#d55e00', dark: '#000000', neutral: '#e5e5e5' },
    palette: ['#0072b2', '#56b4e9', '#009e73', '#e69f00', '#d55e00', '#f0e442', '#000000', '#555555', '#999999', '#e5e5e5', '#ffffff', '#002b44'] }),
  theme({ id: 'tableau10', name: 'Tableau 10', group: 'library', dark: false, source: 'Tableau 10 (Tableau Software)', canvas: '#ffffff', ink: '#4e4e4e',
    roles: { primary: '#4e79a7', secondary: '#9c755f', positive: '#59a14f', warning: '#edc948', danger: '#e15759', dark: '#2f3b4c', neutral: '#e4e2df' },
    palette: ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#9c755f', '#bab0ac', '#2f3b4c', '#555555', '#111111', '#ffffff'] }),
  theme({ id: 'category10', name: 'd3 Category10', group: 'library', dark: false, source: 'd3-scale-chromatic schemeCategory10', canvas: '#ffffff', ink: '#333333',
    roles: { primary: '#1f77b4', secondary: '#8c564b', positive: '#2ca02c', warning: '#ff7f0e', danger: '#d62728', dark: '#202020', neutral: '#e3e3e3' },
    palette: ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#8c564b', '#7f7f7f', '#bcbd22', '#17becf', '#202020', '#555555', '#e3e3e3', '#ffffff'] }),
  theme({ id: 'brewer-set1', name: 'ColorBrewer Set1', group: 'library', dark: false, source: 'ColorBrewer 2.0 (Cynthia Brewer), Set1', canvas: '#ffffff', ink: '#333333', shape: 'rect',
    roles: { primary: '#377ab8', secondary: '#a65628', positive: '#4daf4a', warning: '#ff7f00', danger: '#e41a1c', dark: '#222222', neutral: '#e6e6e6' },
    palette: ['#e41a1c', '#377eb8', '#4daf4a', '#ff7f00', '#ffff33', '#a65628', '#999999', '#222222', '#555555', '#e6e6e6', '#ffffff', '#0b3a5e'] }),
  theme({ id: 'brewer-dark2', name: 'ColorBrewer Dark2', group: 'library', dark: false, source: 'ColorBrewer 2.0 (Cynthia Brewer), Dark2', canvas: '#ffffff', ink: '#444444',
    roles: { primary: '#1b9e77', secondary: '#666666', positive: '#66a61e', warning: '#e6ab02', danger: '#d95f02', dark: '#222222', neutral: '#e5e5e5' },
    palette: ['#1b9e77', '#d95f02', '#66a61e', '#e6ab02', '#a6761d', '#666666', '#222222', '#0f5c45', '#8a3b00', '#999999', '#e5e5e5', '#ffffff'] }),
  theme({ id: 'carbon', name: 'IBM Carbon g100', group: 'library', dark: true, source: 'IBM Carbon Design System, g100 theme', canvas: '#161616', ink: '#8d8d8d', shape: 'rect',
    roles: { primary: '#0f62fe', secondary: '#393939', positive: '#24a148', warning: '#f1c21b', danger: '#da1e28', dark: '#262626', neutral: '#2b2b2b' },
    palette: ['#0f62fe', '#4589ff', '#24a148', '#42be65', '#f1c21b', '#ff832b', '#da1e28', '#393939', '#6f6f6f', '#c6c6c6', '#f4f4f4', '#161616'] }),
  theme({ id: 'primer', name: 'GitHub Primer', group: 'library', dark: false, source: 'GitHub Primer, light scale', canvas: '#ffffff', ink: '#57606a', border: '#d0d7de', border_width: 1,
    roles: { primary: '#0969da', secondary: '#57606a', positive: '#1a7f37', warning: '#9a6700', danger: '#cf222e', dark: '#24292f', neutral: '#eaeef2' },
    palette: ['#0969da', '#1a7f37', '#9a6700', '#bc4c00', '#cf222e', '#57606a', '#24292f', '#0550ae', '#116329', '#d0d7de', '#f6f8fa', '#ffffff'] }),
  theme({ id: 'solarized-light', name: 'Solarized Light', group: 'library', dark: false, source: 'Solarized (Ethan Schoonover)', canvas: '#fdf6e3', ink: '#586e75',
    roles: { primary: '#268bd2', secondary: '#586e75', positive: '#859900', warning: '#b58900', danger: '#dc322f', dark: '#073642', neutral: '#eee8d5' },
    palette: ['#268bd2', '#2aa198', '#859900', '#b58900', '#cb4b16', '#dc322f', '#073642', '#586e75', '#93a1a1', '#eee8d5', '#fdf6e3', '#002b36'] }),
  theme({ id: 'solarized-dark', name: 'Solarized Dark', group: 'library', dark: true, source: 'Solarized (Ethan Schoonover)', canvas: '#002b36', ink: '#839496',
    roles: { primary: '#268bd2', secondary: '#073642', positive: '#859900', warning: '#b58900', danger: '#dc322f', dark: '#00212b', neutral: '#0a3a46' },
    palette: ['#268bd2', '#2aa198', '#859900', '#b58900', '#cb4b16', '#dc322f', '#073642', '#586e75', '#93a1a1', '#eee8d5', '#fdf6e3', '#002b36'] }),
  theme({ id: 'gruvbox', name: 'Gruvbox Dark', group: 'library', dark: true, source: 'gruvbox (Pavel Pertsev)', canvas: '#282828', ink: '#a89984',
    roles: { primary: '#458688', secondary: '#504945', positive: '#98971a', warning: '#d79921', danger: '#cc241d', dark: '#1d2021', neutral: '#3c3836' },
    palette: ['#cc241d', '#98971a', '#d79921', '#458588', '#689d6a', '#d65d0e', '#504945', '#665c54', '#a89984', '#ebdbb2', '#1d2021', '#fbf1c7'] }),
];

export const DEFAULT_THEME = 'signal';

export function getTheme(id?: string | null): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME)!;
}

// ---------------- 색 계산 ----------------
export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}
export function rgbToHex([r, g, b]: [number, number, number]): string {
  return '#' + [r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('');
}
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** 채움색 위에서 더 잘 읽히는 글자색(검정 또는 흰색) */
export function contrastText(fill: string): string {
  return contrast(fill, K) >= contrast(fill, W) ? K : W;
}
/** f(0~1)만큼 어둡게. 연결점 색은 darken(fill, 0.2) */
export function darken(hex: string, f: number): string {
  return rgbToHex(hexToRgb(hex).map((c) => c * (1 - f)) as [number, number, number]);
}
export function mix(a: string, b: string, t: number): string {
  const p = hexToRgb(a), q = hexToRgb(b);
  return rgbToHex([0, 1, 2].map((i) => p[i] + (q[i] - p[i]) * t) as [number, number, number]);
}
/** HSL(색상 0~360, 채도 0~1, 명도 0~1) */
export function hsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

// ---------------- 외형 결정 ----------------
export function kindColor(theme: Theme, kind: NodeKind): string {
  const r = theme.roles;
  const base: Record<NodeKind, string> = {
    start: r.positive, end: r.dark, agent: r.primary, task: r.secondary, decision: r.warning, approval: r.danger,
    gate: r.dark, group: r.primary, note: r.neutral, draft: r.neutral,
  };
  return theme.kinds?.[kind] ?? base[kind];
}

export function defaultShape(theme: Theme, kind: NodeKind): NodeShape {
  if (kind === 'start' || kind === 'end') return 'pill';
  if (kind === 'decision') return 'hexagon';
  if (kind === 'note') return 'document';
  return theme.shape;
}

export interface ResolvedNodeStyle {
  shape: NodeShape; fill: string; border: string; border_width: number; text: string; font_size: number;
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; align: 'left' | 'center' | 'right';
  shadow: ShadowLevel; width: 'auto' | number;
  /** 연결점 원 색 */
  socket: string;
}

/**
 * 테마 기본값 위에 node.style을 덮어쓴 최종 외형.
 * 테두리를 정하지 않은 노드의 채움색이 캔버스와 거의 같으면(대비 1.5 미만) 선 색 쪽으로 섞은 얇은 테두리를 그려 노드가 묻히지 않게 한다.
 */
export function resolveNodeStyle(node: Pick<FlowNode, 'kind' | 'style'>, theme: Theme, canvas: string = theme.canvas): ResolvedNodeStyle {
  const s: NodeStyle = node.style ?? {};
  const fill = s.fill ?? kindColor(theme, node.kind);
  const faint = s.border === undefined && theme.border === 'none' && contrast(fill, canvas) < 1.5;
  const border = s.border ?? (faint ? mix(fill, theme.ink, 0.55) : theme.border);
  return {
    shape: s.shape ?? defaultShape(theme, node.kind),
    fill,
    border,
    border_width: border === 'none' ? 0 : (s.border_width ?? (faint ? 1.5 : theme.border_width || 2)),
    text: s.text ?? theme.node_text ?? contrastText(fill),
    font_size: s.font_size ?? 13,
    bold: s.bold ?? true,
    italic: s.italic ?? false,
    underline: s.underline ?? false,
    strike: s.strike ?? false,
    align: s.align ?? 'center',
    shadow: s.shadow ?? 'float',
    width: s.width ?? 'auto',
    socket: theme.dark && luminance(fill) < 0.05 ? mix(fill, W, 0.35) : darken(fill, 0.2),
  };
}

export interface ResolvedEdgeStyle { color: string; width: number; pattern: NonNullable<EdgeStyle['pattern']>; arrow: NonNullable<EdgeStyle['arrow']> }

/** 테마 → 선 유형 → edge.style 순서로 덮어쓴 최종 선 외형 */
export function resolveEdgeStyle(edge: Pick<FlowEdge, 'style' | 'type'>, flow: Pick<Flow, 'edge_types'>, theme: Theme): ResolvedEdgeStyle {
  const typed = edge.type ? flow.edge_types?.find((t) => t.id === edge.type)?.style ?? {} : {};
  const s = { ...typed, ...(edge.style ?? {}) };
  return { color: s.color ?? theme.ink, width: s.width ?? theme.edge_width, pattern: s.pattern ?? 'solid', arrow: s.arrow ?? 'end' };
}

/** SVG stroke-dasharray. 굵기에 비례한다 */
export function dashArray(pattern: ResolvedEdgeStyle['pattern'], width: number): string | undefined {
  const w = Math.max(1, width);
  switch (pattern) {
    case 'dashed': return `${w * 3} ${w * 2}`;
    case 'dotted': return `0 ${w * 2}`; // stroke-linecap: round 필요
    case 'dashdot': return `${w * 4} ${w * 1.5} 0 ${w * 1.5}`;
    case 'long': return `${w * 7} ${w * 2.5}`;
    default: return undefined;
  }
}
