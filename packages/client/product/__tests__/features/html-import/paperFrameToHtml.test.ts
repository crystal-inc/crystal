import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  paperFileTokens,
  paperFrameToHtml,
} from '@/features/html-import/paper/paperFrameToHtml';
import { placesOf } from '@/features/html-import/core/joinDesigns';

const frame = readFileSync(
  new URL('./fixtures/paperFrame.tsx.txt', import.meta.url),
  'utf8',
);
const tokens = paperFileTokens([
  { name: '--color-ink', type: 'color', value: '#0E2438' },
  { name: '--color-buoy', type: 'color', value: '#E4572E' },
  { name: '--color-accent', type: 'color', value: 'var(--color-buoy)' },
  { name: '--loop', type: 'color', value: 'var(--loop)' },
  { name: '--bad;}</style>', type: 'color', value: 'red' },
  { name: '--spacing-card', type: 'spacing', value: '24px</style>' },
]);

it('reads the tokens of a file, one naming another included', () => {
  expect([...tokens.values]).toEqual([
    ['--color-ink', { path: 'color-ink', type: 'color', source: '#0E2438' }],
    ['--color-buoy', { path: 'color-buoy', type: 'color', source: '#E4572E' }],
    [
      '--color-accent',
      { path: 'color-accent', type: 'color', source: '#E4572E' },
    ],
  ]);
  expect(tokens.css).not.toMatch(/<|bad/);
  expect(tokens.css).toContain('--color-accent:var(--color-buoy)');
});

it('draws a frame as Paper wrote it, components drawn out, names kept', () => {
  const design = paperFrameToHtml(
    { jsx: frame, width: 1280, height: 411 },
    tokens,
  );
  expect(design.rootSelector).toBeDefined();
  expect(design.html).toContain('width:1280px');
  const names = [...design.html.matchAll(/aria-label="([^"]+)"/g)].map(
    ([, name]) => name,
  );
  const known = [...(design.tokens?.layers.values() ?? [])].map(
    ({ name }) => name,
  );
  // Paper's ids (`a10.d`) name nothing: such a layer is called by its kind.
  expect(
    new Set(
      [...names, ...known].filter((name) => !name!.startsWith('tokens-')),
    ),
  ).toEqual(
    new Set(['Components', 'Cards', 'Frame', 'Text', 'Rectangle', 'svg']),
  );
  expect(design.warnings).toEqual([]);
});

it('gives a frame the size Paper left out of its code', () => {
  const html = (width: number | null) =>
    paperFrameToHtml(
      { jsx: `<div style={{ color: 'red' }}>x</div>`, width, height: null },
      tokens,
    ).html;
  expect(html(320)).toContain('width:320px');
  expect(html(null)).toContain('width:max-content');
});

it.each([
  ['a fragment', `export default () => <><div style={{}}>x</div></>;`],
  ['a component', `const Tile = () => <div style={{}}>x</div>; <Tile />`],
])('gives the size to the one element in %s', (_name, jsx) => {
  const { html } = paperFrameToHtml({ jsx, width: 320, height: 180 }, tokens);
  expect(html).toContain('width:320px;height:180px');
});

it('stands frames without a place in rows beside the others', () => {
  const loose = { x: null, y: null, width: 10, height: 20 };
  expect(
    placesOf([{ x: 50, y: -5, width: 100, height: 9 }, loose, loose, loose]),
  ).toEqual([
    { x: 50, y: -5 },
    { x: 250, y: -5 },
    { x: 360, y: -5 },
    { x: 250, y: 115 },
  ]);
  expect(placesOf([loose])).toEqual([{ x: 0, y: 0 }]);
});
