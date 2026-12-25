import { describe, expect, it } from 'vitest';
import { derive } from '../src/derive';
import { mapThroughChannel, type LinkHost } from '../src/link';
import { CaptureBusyError, CaptureCancelledError } from '../src/probe';
import type { Frame } from '../src/frame';
import { VITE_PROJECT, viteHost } from './_viteProject';

/**
 * A program that is really executed: its module is JS, run with the override
 * table a page script hands it — exactly what the channel relies on.
 */
const SOURCES = new Map([
  [
    'src/theme.js',
    `const theme = { accent: '#5b3df5', radius: 14, label: 'Choose plan' };
const revalidate = 60;
return theme;`,
  ],
]);

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

function fakeHost(): LinkHost & { starts: number } {
  const copies = new Map<string, ReadonlyMap<string, string>>();
  const host = {
    starts: 0,
    concurrency: 2,
    async start(files: ReadonlyMap<string, string>) {
      const merged = new Map(SOURCES);
      for (const [f, t] of files) merged.set(f, t);
      const code = merged.get('src/theme.js')!;
      // the build reads this option from the source, as Next does with a route's
      if (!/const revalidate = \d+;/.test(code))
        throw new Error('revalidate must be written out');
      new Function(code); // a copy that does not compile does not start
      host.starts++;
      const url = `copy:${host.starts}`;
      copies.set(url, merged);
      return url;
    },
    async capture(url: string, script: string): Promise<Frame> {
      const table = JSON.parse(
        /globalThis\.__crystalLit = (\{.*?\});/.exec(script)?.[1] ?? '{}',
      ) as Record<string, unknown>;
      const g = globalThis as { __crystalLit?: Record<string, unknown> };
      g.__crystalLit = table;
      try {
        const theme = new Function(copies.get(url)!.get('src/theme.js')!)() as {
          accent: string;
          radius: number;
          label: string;
        };
        return {
          boundary: 'test',
          viewport: { w: 400, h: 300 },
          nodes: [
            {
              key: 'body',
              parent: null,
              role: 'button',
              box: { x: 0, y: 0, w: 200, h: 40 },
              paint: { fill: rgb(theme.accent), radius: theme.radius },
              text: theme.label,
            },
          ],
        };
      } finally {
        delete g.__crystalLit;
      }
    },
  };
  return host;
}

describe('mapThroughChannel', () => {
  it('narrows the channel when the widest tier breaks the program, then maps through one copy', async () => {
    const host = fakeHost();
    const result = await mapThroughChannel(SOURCES, host, { noiseRuns: 0 });
    // a number the build needs written out becomes a lookup: the numbers tier is dropped
    expect(result.tier).toBe('values');
    expect(result.log.some((l) => /does not start/.test(l))).toBe(true);
    const role = (raw: string) =>
      result.map.roles.get(result.map.literals.find((l) => l.raw === raw)!.id);
    expect(role('#5b3df5')).toMatchObject({
      kind: 'visual',
      effects: [{ obs: 'body|fill' }],
    });
    expect(role('Choose plan')).toMatchObject({
      kind: 'visual',
      effects: [{ obs: 'body|text' }],
    });
    expect(result.unmapped).toBeGreaterThan(0); // the numbers are left off the channel at this tier
    // one plain copy, one broken attempt that never started, one instrumented copy
    expect(host.starts).toBe(2);
  });

  it('binds the constants of a TypeScript and JSX project at the widest tier', async () => {
    const result = await mapThroughChannel(
      VITE_PROJECT,
      viteHost(VITE_PROJECT),
      {
        noiseRuns: 1,
      },
    );
    expect(
      result.log.filter((l) => /narrowing|does not start/.test(l)),
    ).toEqual([]);
    expect(result.tier).toBe('code');
    expect(result.inst.files.has('package.json')).toBe(false);
    const { bindings, tokens } = derive(result.map, VITE_PROJECT);
    const constants = new Set(
      bindings.map((b) => `${b.attr} ← ${b.literal.file} ${b.literal.raw}`),
    );
    expect([...constants]).toEqual(
      expect.arrayContaining([
        'fill ← src/theme.ts #5b3df5',
        'fill ← src/theme.ts #ffffff80',
        'radius ← src/theme.ts 14',
        'fontSize ← src/theme.ts 18',
        'text ← src/main.tsx Starter',
        `text ← src/Card.tsx Don't worry, 3 days free`,
      ]),
    );
    expect(tokens.map((t) => `${t.path} ${t.value}`)).toEqual(
      expect.arrayContaining([
        'color.accent #5b3df5',
        'color.surface #ffffff80',
        'size.radius 14px',
      ]),
    );
  });

  describe('a capture that gives no verdict', () => {
    /** The host with `answer` in the way of its nth capture. */
    const interrupted = (at: (n: number) => Error | null) => {
      const host = fakeHost();
      let captures = 0;
      return {
        host: {
          ...host,
          start: host.start,
          capture: async (url: string, script: string) => {
            const error = at(++captures);
            if (error) throw error;
            return host.capture(url, script);
          },
        } satisfies LinkHost,
        captures: () => captures,
      };
    };

    it('does not narrow the channel when the check of a tier found no free capture', async () => {
      // 1: the reference; 2: the check of the first tier that starts
      const { host } = interrupted((n) =>
        n === 2 ? new CaptureBusyError('busy') : null,
      );
      await expect(
        mapThroughChannel(SOURCES, host, { noiseRuns: 0 }),
      ).rejects.toBeInstanceOf(CaptureBusyError);
    });

    it('narrows the channel when the program of a tier fails while it is looked at', async () => {
      const { host } = interrupted((n) =>
        n === 2 ? new Error('the page did not render') : null,
      );
      const result = await mapThroughChannel(SOURCES, host, { noiseRuns: 0 });
      expect(result.tier).toBe('styles');
    });

    it('counts values it could not measure as not mapped', async () => {
      const measured = await mapThroughChannel(SOURCES, fakeHost(), {
        noiseRuns: 0,
      });
      const { host } = interrupted((n) =>
        n > 3 ? new CaptureBusyError('busy') : null,
      );
      const result = await mapThroughChannel(SOURCES, host, { noiseRuns: 0 });
      expect([...result.map.roles.values()].map((r) => r.kind)).toContain(
        'unmeasured',
      );
      expect(result.unmapped).toBeGreaterThan(measured.unmapped);
    });

    it('ends the whole run when it is cancelled', async () => {
      const { host, captures } = interrupted((n) =>
        n >= 4 ? new CaptureCancelledError('cancelled') : null,
      );
      await expect(
        mapThroughChannel(
          SOURCES,
          { ...host, concurrency: 1 },
          { noiseRuns: 0 },
        ),
      ).rejects.toBeInstanceOf(CaptureCancelledError);
      await new Promise((r) => setTimeout(r, 0));
      expect(captures()).toBe(4);
    });
  });
});
