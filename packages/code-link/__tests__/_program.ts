// A small program and its "renderer", for tests that must not start a real
// app. The renderer reads the sources the way a running program would: by
// value, through indirection (a theme object, a list of records, a style),
// so the probe has to discover the mapping exactly as it does for real code.

import type { Execution } from '../src/probe';
import { nudgedSources } from '../src/probe';
import type { Frame, FrameNode } from '../src/frame';

export const SOURCES = new Map<string, string>([
  [
    'src/theme.ts',
    `export const theme = {
  ink: '#16141f',
  surface: '#ffffff',
  accent: '#5b3df5',
  radius: 14,
};
`,
  ],
  [
    'src/App.tsx',
    `import { theme } from './theme';
// spacing between cards
const plans = [
  { name: 'Starter' },
  { name: 'Studio' },
];
const style = { fontSize: 18, gap: 20, unused: 7 };
const heading = 'Pricing';
mount('root');
`,
  ],
]);

const get = (text: string, re: RegExp): string => {
  const m = re.exec(text);
  if (!m?.[1]) throw new Error(`program does not start: ${re}`);
  return m[1];
};

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** Render the program to a frame. `jitter` makes one property move on its own. */
export function render(
  sources: ReadonlyMap<string, string>,
  jitter = 0,
): Frame {
  const theme = sources.get('src/theme.ts') ?? '';
  const app = sources.get('src/App.tsx') ?? '';
  if (get(app, /mount\('([^']*)'\)/) !== 'root')
    return { boundary: 'test', viewport: { w: 800, h: 600 }, nodes: [] };
  const ink = get(theme, /ink: '(#[0-9a-f]{6})'/);
  const surface = get(theme, /surface: '(#[0-9a-f]{6})'/);
  const accent = get(theme, /accent: '(#[0-9a-f]{6})'/);
  const radius = Number(get(theme, /radius: (\d+)/));
  const fontSize = Number(get(app, /fontSize: (\d+)/));
  const gap = Number(get(app, /gap: (\d+)/));
  // a program may name the width of its buttons and the space around them
  const size = (name: string, otherwise: number) =>
    Number(new RegExp(`${name}: (\\d+)`).exec(app)?.[1] ?? otherwise);
  const inset = size('inset', 24);
  const names = [...app.matchAll(/name: '([^']*)'/g)].map((m) => m[1] ?? '');
  const nodes: FrameNode[] = [
    {
      key: 'root',
      parent: null,
      role: 'main',
      box: { x: 0, y: 0, w: 800, h: 600 },
      paint: { fill: rgb('#f4f2ee') },
    },
    {
      key: 'root/heading',
      parent: 'root',
      role: 'h1',
      box: { x: 40, y: 0, w: 720, h: 32 },
      paint: {
        color: rgb(ink),
        fontSize: 28,
        fontWeight: 700,
        fontFamily: 'Inter',
      },
      text: get(app, /heading = '([^']*)'/),
    },
    {
      key: 'root/row',
      parent: 'root',
      role: 'section',
      box: { x: 40, y: 40, w: 720, h: 200 },
      paint: {},
    },
    // a badge whose width depends on when something loads: noise
    {
      key: 'root/badge',
      parent: 'root',
      role: 'div',
      box: { x: 0, y: 560, w: 100 + jitter, h: 20 },
      paint: {},
    },
  ];
  names.forEach((name, i) => {
    const x = 40 + i * (240 + gap);
    const card = `root/row/card${i}`;
    nodes.push(
      {
        key: card,
        parent: 'root/row',
        role: 'article',
        box: { x, y: 40, w: 240, h: 200 },
        paint: { fill: rgb(surface), radius },
      },
      {
        key: `${card}/title`,
        parent: card,
        role: 'h3',
        box: { x: x + inset, y: 64, w: 240 - 2 * inset, h: fontSize + 4 },
        paint: {
          color: rgb(ink),
          fontSize,
          fontWeight: 700,
          fontFamily: 'Inter',
        },
        text: name,
      },
      {
        key: `${card}/button`,
        parent: card,
        role: 'button',
        box: { x: x + inset, y: 180, w: size('cta', 192), h: 40 },
        paint: {
          fill: rgb(accent),
          radius: 20,
          color: rgb(surface),
          fontSize: 15,
          fontWeight: 600,
          fontFamily: 'Inter',
        },
        text: 'Choose plan',
      },
    );
  });
  return { boundary: 'test', viewport: { w: 800, h: 600 }, nodes };
}

/** Execution by "rebuilding": every run renders the nudged sources afresh. */
export function rebuild(
  sources: ReadonlyMap<string, string> = SOURCES,
  opts: { noisy?: boolean } = {},
): Execution & { runs: () => number } {
  let runs = 0;
  const jitter = () => (opts.noisy ? (runs % 2) * 13 : 0);
  return {
    runs: () => runs,
    baseline: async () => {
      runs++;
      return render(sources, jitter());
    },
    run: async (set) => {
      runs++;
      const nudged = new Map(sources);
      for (const [f, t] of nudgedSources(sources, set)) nudged.set(f, t);
      try {
        return render(nudged, jitter());
      } catch {
        return { boundary: 'test', viewport: { w: 800, h: 600 }, nodes: [] };
      }
    },
  };
}
