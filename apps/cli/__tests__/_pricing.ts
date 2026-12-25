// A project on disk whose module really runs: two plan cards themed by named
// constants, rendered to a frame with the overrides the live channel hands it.

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Frame, FrameNode } from '@repo/code-link/frame';
import type { LinkHost } from '@repo/code-link/link';

export const VIEWPORT = { w: 1440, h: 900 };

export const APP = `const theme = { surface: '#ffffff', accent: '#5b3df5', radius: 14 };
const plans = [{ name: 'Starter' }, { name: 'Studio' }];
return { theme, plans };`;

export async function pricingProject(app = APP): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crystal-cli-test-'));
  await mkdir(join(dir, 'src'));
  await writeFile(join(dir, 'src/app.js'), app);
  return dir;
}

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** `onCapture` runs while the project is being captured, as a developer who saves meanwhile. */
export function pricingHost(
  dir: string,
  onCapture: () => Promise<void> = async () => undefined,
): LinkHost {
  const copies = new Map<string, string>();
  return {
    concurrency: 1,
    async start(files) {
      const url = `copy:${copies.size}`;
      copies.set(
        url,
        files.get('src/app.js') ??
          (await readFile(join(dir, 'src/app.js'), 'utf8')),
      );
      return url;
    },
    async capture(url, script) {
      await onCapture();
      const page = globalThis as { __crystalLit?: unknown };
      page.__crystalLit = JSON.parse(
        /globalThis\.__crystalLit = (\{.*?\});/.exec(script)?.[1] ?? '{}',
      );
      try {
        const { theme, plans } = new Function(copies.get(url)!)() as {
          theme: Theme;
          plans: { name: string }[];
        };
        return frame(theme, plans);
      } finally {
        delete page.__crystalLit;
      }
    },
  };
}

interface Theme {
  surface: string;
  accent: string;
  radius: number;
  /** the width of the buttons, for a program that names it */
  button?: number;
}

function frame(theme: Theme, plans: { name: string }[]): Frame {
  return {
    boundary: 'web',
    viewport: VIEWPORT,
    nodes: [
      {
        key: 'body',
        parent: null,
        role: 'body',
        box: { x: 0, y: 0, w: 1440, h: 900 },
        paint: { fill: rgb('#f4f2ee') },
      },
      ...plans.flatMap(({ name }, i): FrameNode[] => [
        {
          key: `body/card${i}`,
          parent: 'body',
          role: 'article',
          box: { x: 40 + i * 300, y: 40, w: 280, h: 200 },
          paint: { fill: rgb(theme.surface), radius: theme.radius },
        },
        {
          key: `body/card${i}/title`,
          parent: `body/card${i}`,
          role: 'h3',
          box: { x: 64 + i * 300, y: 64, w: 200, h: 22 },
          paint: { color: rgb('#16141f'), fontSize: 18, fontWeight: 700 },
          text: name,
        },
        {
          key: `body/card${i}/cta`,
          parent: `body/card${i}`,
          role: 'button',
          box: { x: 64 + i * 300, y: 180, w: theme.button ?? 200, h: 40 },
          paint: { fill: rgb(theme.accent), radius: 20 },
        },
      ]),
    ],
  };
}
