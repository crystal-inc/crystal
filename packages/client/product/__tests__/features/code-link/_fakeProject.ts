import type { Frame, FrameNode } from '@repo/code-link/frame';
import type { ProjectLink } from '@/features/code-link/application/projectLink';

/**
 * A project whose module is really executed with the overrides the live
 * channel hands it, and rendered to a frame: two plan cards from one list,
 * themed by named constants, with one title size both cards share that is not
 * named (`fontSize` names a parameter) — what a real app looks like to the engine.
 */
export const THEME = `const theme = { surface: '#ffffff', accent: '#5b3df5', radius: 14, fontSize: 18 };
const plans = [{ name: 'Starter' }, { name: 'Studio' }];
return { theme, plans };`;

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** The program of a copy: its scripts, one after another. */
const program = (copy: ReadonlyMap<string, string>) =>
  [...copy]
    .filter(([path]) => path.endsWith('.js'))
    .map(([, text]) => text)
    .join('\n');

export function fakeProject(
  scripts: readonly (readonly [string, string])[] = [['src/app.js', THEME]],
): ProjectLink & { files: Map<string, string> } {
  const files = new Map(scripts);
  const copies = new Map<string, Map<string, string>>();
  let n = 0;
  return {
    files,
    concurrency: 2,
    async readSources() {
      return { sources: new Map(files), truncated: false };
    },
    async writeSources(edits) {
      const written: string[] = [];
      const stale: string[] = [];
      for (const e of edits) {
        if ((files.get(e.path) ?? null) !== e.expected) stale.push(e.path);
        else {
          files.set(e.path, e.text);
          written.push(e.path);
        }
      }
      return { written, stale };
    },
    async start(overrides) {
      const copy = new Map(files);
      for (const [f, t] of overrides) copy.set(f, t);
      new Function(program(copy));
      const url = `copy:${++n}`;
      copies.set(url, copy);
      return url;
    },
    async capture(url: string, script: string): Promise<Frame> {
      const g = globalThis as { __crystalLit?: unknown };
      g.__crystalLit = JSON.parse(
        /globalThis\.__crystalLit = (\{.*?\});/.exec(script)?.[1] ?? '{}',
      );
      try {
        const { theme, plans } = new Function(program(copies.get(url)!))() as {
          theme: {
            surface: string;
            accent: string;
            radius: number;
            fontSize: number;
            /** the width of the buttons, for a program that names it */
            button?: number;
          };
          plans: { name: string }[];
        };
        return {
          boundary: 'web',
          viewport: { w: 1440, h: 900 },
          nodes: [
            {
              key: 'body',
              parent: null,
              role: 'body',
              box: { x: 0, y: 0, w: 1440, h: 900 },
              paint: { fill: rgb('#f4f2ee') },
            },
            ...plans.flatMap((p, i): FrameNode[] => [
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
                paint: {
                  color: rgb('#16141f'),
                  fontSize: theme.fontSize,
                  fontWeight: 700,
                  fontFamily: 'Inter',
                },
                text: p.name,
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
      } finally {
        delete g.__crystalLit;
      }
    },
    async stop() {},
  };
}
