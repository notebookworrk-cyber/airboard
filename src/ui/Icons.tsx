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
