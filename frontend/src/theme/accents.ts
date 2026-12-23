/**
 * The accent palette (chosen by LCA 2026-12-23): eight colours, each a pale
 * `tint` to fill a tile with, the vivid `main` for icons and large figures, and
 * `text`, a darker shade of the same hue that stays readable (WCAG AA) on the
 * tint and on the page. Dark mode turns each pair around: deep tint, light text.
 *
 * Use as theme roles: `bgcolor: 'accent.blue.tint'`, `color: 'accent.blue.text'`.
 */
export const ACCENT_NAMES = [
  'cyan',
  'blue',
  'purple',
  'pink',
  'orange',
  'yellow',
  'green',
  'red',
] as const;
export type AccentName = (typeof ACCENT_NAMES)[number];

export interface Accent {
  tint: string;
  main: string;
  text: string;
}
export type Accents = Record<AccentName, Accent>;

export const accents: { light: Accents; dark: Accents } = {
  light: {
    cyan: { tint: '#cffafe', main: '#0891b2', text: '#0e7490' },
    blue: { tint: '#dbeafe', main: '#2563eb', text: '#1d4ed8' },
    purple: { tint: '#f3e8ff', main: '#9333ea', text: '#7e22ce' },
    pink: { tint: '#fce7f3', main: '#db2777', text: '#be185d' },
    orange: { tint: '#ffedd5', main: '#ea580c', text: '#b93c0b' },
    yellow: { tint: '#fef9c3', main: '#ca8a04', text: '#925a05' },
    green: { tint: '#dcfce7', main: '#16a34a', text: '#137a39' },
    red: { tint: '#fee2e2', main: '#dc2626', text: '#b91c1c' },
  },
  dark: {
    cyan: { tint: '#083344', main: '#22d3ee', text: '#67e8f9' },
    blue: { tint: '#172554', main: '#60a5fa', text: '#93c5fd' },
    purple: { tint: '#3b0764', main: '#c084fc', text: '#d8b4fe' },
    pink: { tint: '#500724', main: '#f472b6', text: '#f9a8d4' },
    orange: { tint: '#431407', main: '#fb923c', text: '#fdba74' },
    yellow: { tint: '#422006', main: '#facc15', text: '#fde047' },
    green: { tint: '#052e16', main: '#4ade80', text: '#86efac' },
    red: { tint: '#450a0a', main: '#f87171', text: '#fca5a5' },
  },
};

/** One colour per kind of thing, the same on every page. */
export const KIND_ACCENT = {
  home: 'cyan',
  student: 'blue',
  teacher: 'purple',
  course: 'green',
  enrollment: 'pink',
  liveClass: 'orange',
  profile: 'pink',
} as const satisfies Record<string, AccentName>;

/** The colour of the nth tile in a list: neighbours always differ. */
export const accentAt = (index: number): AccentName =>
  ACCENT_NAMES[index % ACCENT_NAMES.length] ?? 'blue';
