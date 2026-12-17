import { describe, expect, it } from 'vitest';
import { mapThroughChannel, type LinkHost } from '../src/link';
import type { Frame } from '../src/frame';

/**
 * A program that is really executed: its module is JS, run with the override
 * table a page script hands it — exactly what the channel relies on.
 */
const SOURCES = new Map([
  [
    'src/theme.js',
    `const theme = { accent: '#5b3df5', radius: 14, label: 'Choose plan' };
const sizes = { 2: 'small' };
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
      new Function(merged.get('src/theme.js')!); // a copy that does not compile does not start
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
    // instrumenting the number used as an object key does not compile: the numbers tier is dropped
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
});
