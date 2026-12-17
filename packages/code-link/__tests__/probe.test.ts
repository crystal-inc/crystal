import { describe, expect, it } from 'vitest';
import { probe } from '../src/probe';
import { rebuild, SOURCES } from './_program';

const role = (map: Awaited<ReturnType<typeof probe>>, raw: string) => {
  const l = map.literals.find((x) => x.raw === raw);
  if (!l) throw new Error(`no literal ${raw}`);
  return map.roles.get(l.id);
};

describe('probe', () => {
  it('finds what every literal decides, through a theme object', async () => {
    const map = await probe(SOURCES, rebuild());
    const accent = role(map, '#5b3df5');
    expect(accent?.kind).toBe('visual');
    expect(
      accent?.kind === 'visual' && accent.effects.map((e) => e.obs).sort(),
    ).toEqual(['root/row/card0/button|fill', 'root/row/card1/button|fill']);
    const gap = role(map, '20');
    expect(
      gap?.kind === 'visual' &&
        gap.effects
          .map((e) => `${e.obs}:${Number(e.after) - Number(e.before)}`)
          .sort(),
    ).toEqual(
      [
        'root/row/card1/button|x:1',
        'root/row/card1/title|x:1',
        'root/row/card1|x:1',
      ].sort(),
    );
  });

  it('calls a literal that changes the output structure structural, and an unused one inert', async () => {
    const map = await probe(SOURCES, rebuild());
    expect(role(map, 'root')?.kind).toBe('structural');
    expect(role(map, '7')?.kind).toBe('inert');
  });

  it('never attributes a property that moves on its own to a literal', async () => {
    const map = await probe(SOURCES, rebuild(SOURCES, { noisy: true }), {
      noiseRuns: 2,
    });
    expect(map.unstable).toEqual(new Set(['root/badge|w']));
    for (const r of map.roles.values())
      if (r.kind === 'visual')
        expect(r.effects.some((e) => e.obs === 'root/badge|w')).toBe(false);
  });

  it('clears a group of literals that change nothing in one run', async () => {
    const sources = new Map(SOURCES).set(
      'src/unused.ts',
      'export const a = [1, 2, 3, 4, 5, 6, 7, 8];\n',
    );
    const exec = rebuild(sources);
    const map = await probe(sources, exec, {
      noiseRuns: 0,
      only: (l) => l.file === 'src/unused.ts',
    });
    expect(map.literals).toHaveLength(8);
    expect([...map.roles.values()].every((r) => r.kind === 'inert')).toBe(true);
    expect(exec.runs()).toBe(2); // the baseline and one group
  });
});
