/** @jsxRuntime automatic */
// One line-icon set for the whole app: 16px box, 1.5 stroke, currentColor. Drawn here so the app needs no icon package.
import type { SVGProps } from 'react';

const paths = {
  automation: 'M8.7 2l-5 7H8l-.7 5 5-7H8z',
  clock: 'M8 13.7A5.7 5.7 0 1 0 8 2.3a5.7 5.7 0 0 0 0 11.4ZM8 5v3l2 1.3',
  after: 'M3.7 9.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4M5.4 8H13M10 5l3 3-3 3',
  pause: 'M6 4.7v6.6M10 4.7v6.6',
  exclamation: 'M8 3.5v5M8 12.3v.1',
  stop: 'M5.4 5.4h5.2v5.2H5.4z',
  list: 'M2.5 4h.1M5.5 4h8M2.5 8h.1M5.5 8h8M2.5 12h.1M5.5 12h8',
  phone: 'M5.5 1.8h5a1.4 1.4 0 0 1 1.4 1.4v9.6a1.4 1.4 0 0 1-1.4 1.4h-5a1.4 1.4 0 0 1-1.4-1.4V3.2a1.4 1.4 0 0 1 1.4-1.4zM7.3 11.9h1.4',
  bell: 'M2.5 11.5h11l-1.5-2v-3a4 4 0 0 0-8 0v3zM6.5 13.4q1.5 1.4 3 0',
  plus: 'M8 3.5v9M3.5 8h9',
  minus: 'M3.5 8h9',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5',
  grip: 'M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01',
  chevronDown: 'M4.5 6.5L8 10l3.5-3.5',
  chevronRight: 'M6.5 4.5L10 8l-3.5 3.5',
  chevronUp: 'M4.5 9.5L8 6l3.5 3.5',
  check: 'M3.5 8.5l3 3 6-7',
  swap: 'M3 6h9M9.5 3.5L12 6 9.500 8.500M13 10H4M6.500 7.500L4 10l2.500 2.500',
  eye: 'M2 8s2.200-4 6-4 6 4 6 4-2.200 4-6 4-6-4-6-4zM8 9.700a1.700 1.700 0 100-3.400 1.700 1.700 0 000 3.400z',
  eyeOff: 'M2 8s2.200-4 6-4 6 4 6 4-2.200 4-6 4-6-4-6-4zM3 13L13 3',
  pin: 'M8 9.5V14M5 9.5h6M6 9.5l.5-5h3l.5 5M5.5 2.5h5',
  lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 014 0v2',
  link: 'M7 9a2.5 2.5 0 003.5 0l2-2A2.5 2.5 0 009 3.5l-.5.5M9 7a2.5 2.5 0 00-3.5 0l-2 2A2.5 2.5 0 007 12.5l.5-.5',
  zoomIn: 'M7 4.5v5M4.5 7h5M7 12a5 5 0 100-10 5 5 0 000 10zM10.5 10.5L14 14',
  zoomOut: 'M4.5 7h5M7 12a5 5 0 100-10 5 5 0 000 10zM10.5 10.5L14 14',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  layout: 'M2.5 3.5h4v3h-4zM9.5 9.5h4v3h-4zM6.5 5h1.5a1.5 1.5 0 011.5 1.5v3',
  group: 'M2.5 4.5a2 2 0 012-2h7a2 2 0 012 2v7a2 2 0 01-2 2h-7a2 2 0 01-2-2zM5 6h3M5 9.5h6',
  ungroup: 'M2.5 2.5h5v5h-5zM8.5 8.5h5v5h-5z',
  expand: 'M6 2.5H2.5V6M10 2.5h3.5V6M13.5 10v3.5H10M2.5 10v3.5H6',
  collapse: 'M2.5 6H6V2.5M10 2.5V6h3.5M13.5 10H10v3.5M6 13.5V10H2.5',
  pencil: 'M3 13l.7-3L10.500 3.200a1 1 0 0 1 1.400 0l.9.9a1 1 0 0 1 0 1.400L6 12.300z',
  comment: 'M3 3.5h10v7H8l-3 2.5v-2.5H3z',
  bold: 'M5 3h3.8a2.3 2.3 0 010 4.6H5zM5 7.6h4.4a2.7 2.7 0 010 5.4H5z',
  italic: 'M7 3h5M4 13h5M10 3L6 13',
  underline: 'M4.5 2.5v5a3.5 3.5 0 007 0v-5M3.5 13.5h9',
  strike: 'M3 8h10M10.8 5A2.8 2.3 0 008 3.2c-1.7 0-3 .9-3 2.2M5.2 11A2.8 2.3 0 008 12.8c1.7 0 3-.9 3-2.2',
  alignLeft: 'M2.5 4h11M2.5 8h7M2.5 12h9',
  alignCenter: 'M2.5 4h11M4.5 8h7M3.5 12h9',
  alignRight: 'M2.5 4h11M6.5 8h7M4.5 12h9',
  palette: 'M8 2.5a5.5 5.5 0 000 11c.8 0 1.2-.5 1.2-1.1 0-.7-.5-1-.5-1.6 0-.6.5-1 1.1-1H11a2.5 2.5 0 002.5-2.5c0-2.6-2.5-4.8-5.5-4.8zM5 7.5h.01M6.5 5h.01M9.5 5h.01',
  play: 'M5 3.5l7 4.5-7 4.5z',
  sliders: 'M2.5 5h5M11 5h2.5M9.250 6.750a1.750 1.750 0 100-3.500 1.750 1.750 0 000 3.500zM2.5 11h2.500M8.500 11h5M6.750 12.750a1.750 1.750 0 100-3.500 1.750 1.750 0 000 3.500z',
  panel: 'M4 3h8a1.500 1.500 0 011.500 1.500v7A1.500 1.500 0 0112 13H4a1.500 1.500 0 01-1.500-1.500v-7A1.500 1.500 0 014 3zM10 3v10',
  spark: 'M8 2.500l1.400 4.100 4.100 1.400-4.100 1.400L8 13.500 6.600 9.400 2.500 8l4.100-1.400z',
  download: 'M8 3v7M5 7.500L8 10.500l3-3M3.500 13h9',
  person: 'M8 7.700a2.600 2.600 0 100-5.200 2.600 2.600 0 000 5.200zM3 13.500a5 5 0 0110 0',
  star: 'M8 2.4l1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 11.1l-3.4 1.8.7-3.8-2.8-2.7 3.8-.5z',
  search: 'M7 12a5 5 0 100-10 5 5 0 000 10zM10.5 10.5L14 14',
  folder: 'M2.5 12.5v-9h4l1.5 2h5.5v7z',
  arrowRight: 'M3 8h10M9.5 4.5L13 8l-3.5 3.5',
  dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  flow: 'M2.5 5.5h3v-3h-3zM10.5 13.5h3v-3h-3zM5.5 4h2.5a2 2 0 012 2v4a2 2 0 002 2',
  split: 'M2.5 8h3M5.500 8L9 3.500h4.500M5.500 8h8M5.500 8L9 12.500h4.500',
  clip: 'M12.5 7.5l-4.6 4.6a2.8 2.8 0 01-4-4l5-5a1.9 1.9 0 012.700 2.700l-4.900 4.900a.9.9 0 01-1.300-1.300l4.200-4.200',
  file: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3',
  info: 'M8 13.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM8 7.5V11M8 5h.01',
  warning: 'M8 2.5l6 10.5H2zM8 6.5v3M8 11.5h.01',
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
    <path d={paths[name]} />
  </svg>;
}

/** The socket glyph used on every port: a filled circle with a direction chevron. */
export function SocketGlyph({ size = 14, fill, ink }: { size?: number; fill: string; ink: string }) {
  return <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true" focusable="false">
    <circle cx="7" cy="7" r="6.25" fill={fill} />
    <path d="M5.8 4.4L8.4 7l-2.6 2.6" fill="none" stroke={ink} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
