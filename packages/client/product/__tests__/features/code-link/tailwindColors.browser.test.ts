import { afterEach, describe, expect, it } from 'vitest';
import { parse, print } from '@repo/crystal-format';
import { codeValue, differs } from '@repo/code-link/check';
import { designFollowsCode } from '@repo/code-link/follow';
import type { Frame } from '@repo/code-link/frame';
import { capture, closePages, linked } from './_tailwindPage';

afterEach(closePages);

const card = (name: string, surface: string) =>
  `<article class="w-60 rounded-xl ${surface} p-6"><h3 class="text-lg text-gray-900">${name}</h3></article>`;
const page = ({
  lead = 'text-gray-500',
  surfaces = ['bg-white', 'bg-white'],
} = {}) =>
  `<main class="w-[720px] bg-gray-50 p-8"><p class="${lead}">Plans for every team</p><section class="flex gap-4">${card('Starter', surfaces[0]!)}${card('Studio', surfaces[1]!)}</section></main>`;

describe('a project with the stock Tailwind colours', () => {
  it('links them, and says nothing while nobody changed one', async () => {
    const { baseline, design, compare } = await linked(page());
    expect(design).toContain('#6a7282');
    expect(design).toContain('#f9fafb');
    const report = compare(design, baseline);
    expect(report.violations).toEqual([]);
    expect(report.notCarried).toEqual([]);
  });

  it('says that a colour changed when its class did', async () => {
    const { design, compare } = await linked(page());
    const code = await capture(page({ lead: 'text-gray-700' }));
    expect(compare(design, code).violations).toMatchObject([
      {
        attr: 'fill',
        verdict: 'code-ahead',
        base: '#6a7282',
        code: '#364153',
      },
    ]);
  });

  it('follows the surface of every card into their component', async () => {
    const { contract, design, compare } = await linked(page());
    const code = await capture(
      page({ surfaces: ['bg-stone-100', 'bg-stone-100'] }),
    );
    const report = compare(design, code);
    expect(report.items.filter(differs)).toHaveLength(2);
    const doc = parse(design, { mode: 'strict' }).doc;
    const next = print(designFollowsCode(doc, contract, report));
    expect(parse(next, { mode: 'strict' }).diagnostics).toEqual([]);
    const after = compare(next, code);
    expect(after.items.filter(differs)).toEqual([]);
    expect(after.notCarried).toEqual([]);
  });

  it('takes a colour with nothing of it left for no fill', async () => {
    const frame = await capture('<p class="bg-black/0">Plans</p>');
    expect(frame.nodes.at(-1)!.paint).not.toHaveProperty('fill');
  });
});

describe('a colour the browser answers for', () => {
  it('is the one it paints, the stock palette and what lies outside sRGB', async () => {
    const theme = (await import('tailwindcss/theme.css?raw')).default;
    const palette = [...theme.matchAll(/--color-[\w-]+: ([^;]+);/g)].map(
      (m) => m[1]!,
    );
    expect(palette.length).toBeGreaterThan(200);
    const wide = [
      'color(display-p3 0 1 0)',
      'oklch(0.7 0.3 150)',
      'lab(60 90 -60)',
    ];
    const box = document.createElement('div');
    document.body.append(box);
    const context = Object.assign(document.createElement('canvas'), {
      width: 1,
      height: 1,
    }).getContext('2d', { willReadFrequently: true })!;
    const off: string[] = [];
    for (const css of [...palette, ...wide]) {
      box.style.backgroundColor = css;
      const fill = getComputedStyle(box).backgroundColor;
      context.fillStyle = fill;
      context.fillRect(0, 0, 1, 1);
      const painted = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      const node = { paint: { fill } } as unknown as Frame['nodes'][number];
      const read = String(codeValue(node, 'Frame', 'fill'));
      const channels = [1, 3, 5].map((i) => parseInt(read.slice(i, i + 2), 16));
      if (!channels.every((v, i) => Math.abs(v - painted[i]!) <= 1))
        off.push(`${css}: ${read}, painted ${painted.join(' ')}`);
    }
    box.remove();
    expect(off).toEqual([]);
  });
});
