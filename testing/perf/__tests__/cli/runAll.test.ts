import { describe, expect, it } from 'vitest';
import { runAll, type RunTarget } from '../../src/cli/runAll';
import { PERF_METRICS } from '../../src/metrics/result';

// Every scenario invocation below is pinned to `mixed-1506` — the cheapest
// committed scene — to keep this file in the same sub-second-to-low-single-
// -digit-second range as the rest of this package's test suite (see the
// package README's "Scaling gates" for why mixed-15006 is excluded from
// anything that runs by default).

describe('runAll', () => {
  it('runs one script against an explicit scene and returns a record per (phase, metric)', async () => {
    const { results, timing } = await runAll({ scriptIds: ['hover'], sceneIds: ['mixed-1506'] });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.script).toBe('hover');
      expect(r.scene).toBe('mixed-1506');
    }
    // Every phase reports every metric in the closed set.
    const phases = new Set(results.map((r) => r.phase));
    for (const phase of phases) {
      const metricsForPhase = new Set(results.filter((r) => r.phase === phase).map((r) => r.metric));
      expect(metricsForPhase).toEqual(new Set(PERF_METRICS));
    }
    expect(timing).toBeUndefined();
  }, 30_000);

  it('crosses every selected script with every explicit scene', async () => {
    const { results } = await runAll({ scriptIds: ['hover', 'drag-one'], sceneIds: ['mixed-1506'] });
    const pairs = new Set(results.map((r) => `${r.script}|${r.scene}`));
    expect(pairs).toEqual(new Set(['hover|mixed-1506', 'drag-one|mixed-1506']));
  }, 30_000);

  it('defaults to a script\'s own declared scene when none is given', async () => {
    // drag-one.json bakes `"scene": "mixed-1506"` — see scripts/drag-one.json.
    const { results } = await runAll({ scriptIds: ['drag-one'] });
    expect(new Set(results.map((r) => r.scene))).toEqual(new Set(['mixed-1506']));
  }, 30_000);

  it('reports onProgress once per (script, scene) pair, 1-based and against the true total', async () => {
    const calls: Array<{ target: RunTarget; index: number; total: number }> = [];
    await runAll({
      scriptIds: ['hover', 'drag-one'],
      sceneIds: ['mixed-1506'],
      onProgress: (target, index, total) => calls.push({ target, index, total }),
    });
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.index)).toEqual([1, 2]);
    expect(calls.every((c) => c.total === 2)).toBe(true);
    expect(calls.map((c) => c.target.script)).toEqual(['hover', 'drag-one']);
  }, 30_000);

  it('--repeat runs the scenario multiple times and reports timing, never touching the counters', async () => {
    const once = await runAll({ scriptIds: ['hover'], sceneIds: ['mixed-1506'] });
    const twice = await runAll({ scriptIds: ['hover'], sceneIds: ['mixed-1506'], repeat: 2 });

    expect(twice.timing).toBeDefined();
    expect(twice.timing).toHaveLength(1);
    expect(twice.timing![0]).toMatchObject({ script: 'hover', scene: 'mixed-1506', iterations: 2 });
    expect(twice.timing![0]!.totalMs).toBeGreaterThan(0);
    expect(twice.timing![0]!.meanMs).toBeCloseTo(twice.timing![0]!.totalMs / 2, 5);

    // Counters are deterministic (see the package README's "Booting the
    // editor" determinism claim) — running the scenario a second time for
    // timing purposes must not change what it measured.
    expect(twice.results).toEqual(once.results);
  }, 30_000);

  it('rejects an unknown script id before booting anything', async () => {
    await expect(runAll({ scriptIds: ['does-not-exist'] })).rejects.toThrow(/no script "does-not-exist\.json"/);
  });

  it('rejects an unknown scene id before booting anything', async () => {
    await expect(runAll({ scriptIds: ['hover'], sceneIds: ['not-a-real-scene'] })).rejects.toThrow(
      /unknown scene id "not-a-real-scene"/,
    );
  });
});
