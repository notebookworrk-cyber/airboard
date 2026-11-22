import type { ReactNode } from 'react'

const P = (d: string, k?: string) => <path key={k ?? d} d={d} />

const ICONS: Record<string, ReactNode> = {
  select: P('M4 4l7.07 17 2.51-7.39L21 11.07z'),
  pen: [P('M12 20h9'), P('M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z')],
  pencil: [P('M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'), P('m15 5 4 4')],
  marker: [
    P('m12 19 7-7 3 3-7 7-3-3z'),
    P('m18 13-1.5-7.5L2 2l3.5 14.5L13 18l5-5z'),
    P('m2 2 7.586 7.586'),
    <circle key="c" cx="11" cy="11" r="2" />,
  ],
  highlighter: [P('m9 11-6 6v3h9l3-3'), P('m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4')],
  eraser: [
    P('m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21'),
    P('M22 21H7'),
    P('m5 11 9 9'),
  ],
  line: P('M5 19 19 5'),
  arrow: [P('M7 17 17 7'), P('M7 7h10v10')],
  rect: <rect x="3" y="5" width="18" height="14" rx="2.5" />,
  circle: <circle cx="12" cy="12" r="9" />,
  text: [P('M4 7V4h16v3'), P('M9 20h6'), P('M12 4v16')],
  image: [
    <rect key="r" x="3" y="3" width="18" height="18" rx="3" />,
    <circle key="c" cx="9" cy="9" r="2" />,
    P('m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'),
  ],
  undo: [P('M9 14 4 9l5-5'), P('M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11')],
  redo: [P('m15 14 5-5-5-5'), P('M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13')],
  trash: [P('M3 6h18'), P('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'), P('M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2')],
  download: [P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'), P('m7 10 5 5 5-5'), P('M12 15V3')],
  plus: [P('M12 5v14'), P('M5 12h14')],
  minus: P('M5 12h14'),
  left: P('m15 18-6-6 6-6'),
  right: P('m9 18 6-6-6-6'),
  power: [P('M12 2v10'), P('M18.4 6.6a9 9 0 1 1-12.77.04')],
  help: [<circle key="c" cx="12" cy="12" r="10" />, P('M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3'), P('M12 17h.01')],
  close: [P('M18 6 6 18'), P('m6 6 12 12')],
  minimize: [P('m4 14 6 0 0 6'), P('m20 10-6 0 0-6'), P('M14 10l7-7'), P('M3 21l7-7')],
  hand: [
    P('M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2'),
    P('M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2'),
    P('M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8'),
    P('M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'),
  ],
  convert: [P('M4 7V4h10v3'), P('M9 20h2'), P('M9 4v16'), P('m15 12 2 2 4-4'), P('M15 18h6')],
  brush: [P('m14.5 3.5 6 6L11 19l-4 1 1-4Z'), P('M4 21c0-2 1-3 3-3s3 1 3 3')],
  calligraphy: [P('M3 20h18'), P('m7 16 8-11 4 3-8 11-4-3z'), P('m9 14 4 3')],
  neon: [<path key="a" d="M12 3v2M4.2 6.2l1.4 1.4M2 14h2M20 14h2M18.4 7.6l1.4-1.4" />, <circle key="b" cx="12" cy="14" r="6" />],
  laser: [P('M12 2v6'), P('M12 12v2'), P('M4.9 4.9l1.4 1.4'), P('M2 12h2'), P('M20 12h2'), P('M17.7 6.3l1.4-1.4'), <circle key="c" cx="12" cy="12" r="2" />],
  roundRect: <rect x="3" y="5" width="18" height="14" rx="5" />,
  triangle: P('M12 4 21 20H3Z'),
  polygon: P('m12 3 8 6-3 10H7L4 9Z'),
  connector: [P('M4 17c5 0 5-10 16-10'), <circle key="a" cx="4" cy="17" r="2" />, <circle key="b" cx="20" cy="7" r="2" />],
  sticky: [P('M5 3h14v11l-5 5H5Z'), P('M19 14h-5v5')],
  lasso: [<ellipse key="a" cx="12" cy="12" rx="9" ry="6" />, P('M12 18c0 2 1 3 3 3')],
  layers: [P('m12 3 9 5-9 5-9-5Z'), P('m3 13 9 5 9-5')],
  duplicate: [<rect key="a" x="8" y="8" width="12" height="12" rx="2" />, P('M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2')],
  lock: [<rect key="a" x="5" y="10" width="14" height="10" rx="2" />, P('M8 10V7a4 4 0 0 1 8 0v3')],
  unlock: [<rect key="a" x="5" y="10" width="14" height="10" rx="2" />, P('M8 10V7a4 4 0 0 1 7-2.6')],
  group: [<rect key="a" x="3" y="3" width="9" height="9" rx="2" />, <rect key="b" x="12" y="12" width="9" height="9" rx="2" />],
  ungroup: [<rect key="a" x="3" y="3" width="9" height="9" rx="2" />, <rect key="b" x="12" y="12" width="9" height="9" rx="2" />, P('M12 3h3M9 21h-3')],
  restore: [P('M3 12a9 9 0 1 0 3-6.7'), P('M3 4v5h5')],
  spatial: [P('m12 2 9 5v10l-9 5-9-5V7Z'), P('m3 7 9 5 9-5M12 12v10')],
  crop: [P('M6 2v14a2 2 0 0 0 2 2h14'), P('M2 6h14a2 2 0 0 1 2 2v14')],
  flip: [P('M12 2v20'), P('m8 7-5 5 5 5V7z'), P('m16 7 5 5-5 5V7z')],
  settings: [<circle key="a" cx="12" cy="12" r="3" />, P('M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2v-4h.2a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L3.4 7.1 6.2 4.3l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6V3h4v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1 2.8 2.8-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z')],
  grid: [<rect key="a" x="3" y="3" width="18" height="18" rx="2" />, P('M3 9h18M3 15h18M9 3v18M15 3v18')],
  moon: P('M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z'),
  sun: [<circle key="a" cx="12" cy="12" r="4" />, P('M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4')],
  boards: [<rect key="a" x="3" y="4" width="18" height="16" rx="2" />, P('M9 4v16')],
  check: P('m5 12 4 4L19 6'),
  eye: [<path key="a" d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />, <circle key="b" cx="12" cy="12" r="3" />],
  move: [P('M12 2v20M2 12h20'), P('m9 5 3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3')],
  pdf: [P('M6 2h8l4 4v16H6Z'), P('M14 2v5h5'), P('M9 13h6M9 17h6')],
  svg: [P('M4 4h16v16H4Z'), P('m8 16 4-8 4 8M9.5 13h5')],
  gauge: [P('M4 18a8 8 0 1 1 16 0'), P('m12 14 4-4')],
  bolt: P('M13 2 4 14h7l-1 8 9-12h-7Z'),
  tutorial: [<circle key="a" cx="12" cy="12" r="9" />, P('M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-.9.9-1.8 1.3-1.8 2.8'), P('M12 17h.01')],
  more: [<circle key="a" cx="5" cy="12" r="1.4" />, <circle key="b" cx="12" cy="12" r="1.4" />, <circle key="c" cx="19" cy="12" r="1.4" />],
}

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {ICONS[name]}
    </svg>
  )
}
