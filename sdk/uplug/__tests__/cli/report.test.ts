import { describe, it, expect } from 'vitest';
import { buildReports, formatReports, isBlockedEverywhere } from '../../src/cli/report';

describe('buildReports', () => {
  it('produces one report per host in figma, glaze, penpot order', () => {
    const reports = buildReports(new Set(['node.create']));
    expect(reports.map((r) => r.host)).toEqual(['figma', 'glaze', 'penpot']);
  });

  it('resolves support from the registry (variables unavailable on penpot)', () => {
    const [figma, , penpot] = buildReports(new Set(['variables.set']));
    expect(figma!.entries[0]!.support).toBe('map');
    expect(penpot!.entries[0]!.support).toBe('unavailable');
    expect(penpot!.unavailable).toContain('variables.set');
  });

  it('marks a used method missing from the registry as "missing", never dropped', () => {
    const [figma] = buildReports(new Set(['node.doesNotExist']));
    expect(figma!.entries[0]!.support).toBe('missing');
  });

  it('isBlockedEverywhere lists methods unavailable on every host', () => {
    // node.autoLayoutGrid: figma map, glaze unavailable, penpot map → NOT blocked everywhere
    expect(isBlockedEverywhere(buildReports(new Set(['node.autoLayoutGrid'])))).toEqual([]);
  });

  it('formatReports mentions each host and a convert/unavailable line', () => {
    const out = formatReports(buildReports(new Set(['node.gradientFill', 'variables.set'])));
    expect(out).toContain('figma');
    expect(out).toContain('penpot');
    expect(out.toLowerCase()).toContain('unavailable');
  });
});
