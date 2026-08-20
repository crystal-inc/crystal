import { describe, it, expect } from 'vitest';
import { buildReports, formatReports, isBlockedEverywhere } from '../../src/cli/report';

describe('buildReports', () => {
  it('produces one report per host in figma, crystal, penpot order', () => {
    const reports = buildReports(new Set(['node.create']));
    expect(reports.map((r) => r.host)).toEqual(['figma', 'crystal', 'penpot']);
  });

  it('resolves routed variable support from the registry', () => {
    const [figma, , penpot] = buildReports(new Set(['variables.set']));
    expect(figma!.entries[0]!.support).toBe('map');
    expect(penpot!.entries[0]!.support).toBe('map');
    expect(penpot!.unavailable).not.toContain('variables.set');
  });

  it('marks a used method missing from the registry as "missing", never dropped', () => {
    const [figma] = buildReports(new Set(['node.doesNotExist']));
    expect(figma!.entries[0]!.support).toBe('missing');
  });

  it('isBlockedEverywhere lists methods unavailable on every host', () => {
    // node.autoLayoutGrid: figma map, crystal unavailable, penpot map → NOT blocked everywhere
    expect(isBlockedEverywhere(buildReports(new Set(['node.autoLayoutGrid'])))).toEqual([]);
  });

  it('isBlockedEverywhere returns a method unavailable on every host', () => {
    // No registry method is unavailable on all three hosts, so hand-craft the reports.
    const entry = { method: 'x.blocked', support: 'unavailable' as const };
    const reports = (['figma', 'crystal', 'penpot'] as const).map((host) => ({
      host,
      entries: [entry],
      unavailable: ['x.blocked'],
    }));
    expect(isBlockedEverywhere(reports)).toEqual(['x.blocked']);
  });

  it('formatReports mentions each host and a convert/unavailable line', () => {
    const out = formatReports(buildReports(new Set(['node.gradientFill', 'node.booleanOp'])));
    expect(out).toContain('figma');
    expect(out).toContain('penpot');
    expect(out.toLowerCase()).toContain('unavailable');
  });

  it('reports remove and reparent as mapped on every host', () => {
    const reports = buildReports(new Set(['node.remove', 'node.reparent']));
    for (const report of reports) {
      expect(report.unavailable).toEqual([]);
      expect(report.entries.map((entry) => entry.support)).toEqual(['map', 'map']);
    }
  });

  it('reports line creation unavailable on Penpot without hiding other create primitives', () => {
    const [, , penpot] = buildReports(new Set(['node.create.line']));
    expect(penpot!.unavailable).toEqual(['node.create.line']);
  });

  it('reports target-restricted PDF export as conditional', () => {
    const reports = buildReports(new Set(['node.export.pdf']));
    for (const report of reports) {
      expect(report.entries[0]?.support).toBe('conditional');
      expect(report.unavailable).toEqual([]);
    }
    expect(formatReports(reports)).toContain('CONDITIONAL-TARGET');
  });
});
