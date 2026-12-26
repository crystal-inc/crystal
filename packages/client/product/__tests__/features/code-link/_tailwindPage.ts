// A page of a project with the stock Tailwind v4 theme, as the engine that
// renders the project answers for it.

import { expect } from 'vitest';
import { check } from '@repo/code-link/check';
import { buildContract } from '@repo/code-link/contract';
import { derive } from '@repo/code-link/derive';
import { designState } from '@repo/code-link/design';
import { emitCrystal } from '@repo/code-link/emit';
import type { Frame } from '@repo/code-link/frame';
import { captureFrameInPage, webFrame } from '@repo/code-link/web';
import { resolveSourceUtilities } from '@/features/code-link/application/sourceUtilities';

const viewport = { w: 960, h: 600 };
const opened: HTMLIFrameElement[] = [];
export const closePages = () =>
  opened.splice(0).forEach((frame) => frame.remove());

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

export async function capture(body: string): Promise<Frame> {
  const view = await open(body);
  // the project's page runs the text of this function, not the function
  const run = (view as unknown as { eval: typeof eval }).eval(
    `(${captureFrameInPage.toString()})`,
  ) as typeof captureFrameInPage;
  const { nodes } = await run({ attempts: 20, still: 1 });
  return webFrame(nodes, viewport);
}

/** What a page is linked as, and what is said of a design and of the code after that. */
export async function linked(page: string) {
  const baseline = await capture(page);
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
  const compare = (text: string, code: Frame, held = contract) =>
    check(held, designState(text, held), code, new Map());
  return { baseline, contract, design, compare };
}
