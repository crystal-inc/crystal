import { afterEach, describe, expect, it } from 'vitest';
import { parse, print } from '@repo/crystal-format';
import { check, codeValue, differs } from '@repo/code-link/check';
import { buildContract } from '@repo/code-link/contract';
import { derive } from '@repo/code-link/derive';
import { designState } from '@repo/code-link/design';
import { emitCrystal } from '@repo/code-link/emit';
import { designFollowsCode } from '@repo/code-link/follow';
import type { Frame } from '@repo/code-link/frame';
import { captureFrameInPage, webFrame } from '@repo/code-link/web';
import { resolveSourceUtilities } from '@/features/code-link/application/sourceUtilities';

/**
 * A page of a project with the stock Tailwind v4 theme, whose colours are
 * `oklch()`, as the engine that renders the project answers for them.
 */
const viewport = { w: 960, h: 600 };
const card = (name: string, surface: string) =>
  `<article class="w-60 rounded-xl ${surface} p-6"><h3 class="text-lg text-gray-900">${name}</h3></article>`;
const page = ({
  lead = 'text-gray-500',
  surfaces = ['bg-white', 'bg-white'],
} = {}) =>
  `<main class="w-[720px] bg-gray-50 p-8"><p class="${lead}">Plans for every team</p><section class="flex gap-4">${card('Starter', surfaces[0]!)}${card('Studio', surfaces[1]!)}</section></main>`;

const opened: HTMLIFrameElement[] = [];
afterEach(() => opened.splice(0).forEach((frame) => frame.remove()));

/** The page in a document of its own, with what Tailwind makes of its classes. */
async function open(body: string): Promise<Window> {
  const issues: string[] = [];
  const classes = [...body.matchAll(/class="([^"]*)"/g)].map((m) => m[1]);
  const { styles } = await resolveSourceUtilities(
    {
      file: 'index.html',
      title: 'Plans',
      styles: ['@import "tailwindcss";'],
      nodes: [
        {
          tag: 'body',
          source: { file: 'index.html', start: 0, end: 0 },
          attrs: { class: classes.join(' ') },
        },
      ],
    },
    (issue) => issues.push(issue),
  );
  expect(issues).toEqual([]);
  const frame = document.createElement('iframe');
  opened.push(frame);
  frame.width = String(viewport.w);
  frame.height = String(viewport.h);
  const loaded = new Promise((done) => {
    frame.onload = done;
  });
  frame.srcdoc = `<!doctype html><style>${styles.join('\n')}</style><body>${body}</body>`;
  document.body.append(frame);
  await loaded;
  return frame.contentWindow!;
}

async function capture(body: string): Promise<Frame> {
  const view = await open(body);
  // the project's page runs the text of this function, not the function
  const run = (view as unknown as { eval: typeof eval }).eval(
    `(${captureFrameInPage.toString()})`,
  ) as typeof captureFrameInPage;
  const { nodes } = await run({ attempts: 20, still: 1 });
  return webFrame(nodes, viewport);
}

async function linked() {
  const baseline = await capture(page());
  // a class is no constant of a colour: nothing of this page is bound
  const map = {
    baseline,
    literals: [],
    roles: new Map(),
    unstable: new Set<string>(),
    runs: 0,
    ms: 0,
  };
  const derived = derive(map, new Map());
  const contract = buildContract(derived, 'web', viewport);
  const design = emitCrystal(derived, { title: 'Plans', viewport });
  const compare = (text: string, code: Frame) =>
    check(contract, designState(text, contract), code, new Map());
  return { baseline, contract, design, compare };
}

describe('a project with the stock Tailwind colours', () => {
  it('links them, and says nothing while nobody changed one', async () => {
    const { baseline, design, compare } = await linked();
    expect(design).toContain('#6a7282');
    expect(design).toContain('#f9fafb');
    const report = compare(design, baseline);
    expect(report.violations).toEqual([]);
    expect(report.notCarried).toEqual([]);
  });

  it('says that a colour changed when its class did', async () => {
    const { design, compare } = await linked();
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
    const { contract, design, compare } = await linked();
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
