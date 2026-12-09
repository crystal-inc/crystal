import { describe, expect, it } from 'vitest';
import { runAll, type RunTarget } from '../../src/cli/runAll';
import { PERF_METRICS } from '../../src/metrics/result';

// Every scenario invocation below is pinned to `mixed-1506` — the cheapest
// committed scene — to keep this file in the same sub-second-to-low-single-
// -digit-second range as the rest of this package's test suite (see the
// package README's "Scaling gates" for why mixed-15006 is excluded from
// anything that runs by default).

describe('runAll', () => {
  it('reports all metrics and ordered progress for each requested pair, with stable counters on repeat', async () => {
    const calls: Array<{ target: RunTarget; index: number; total: number }> =
      [];
    const { results, timing } = await runAll({
      scriptIds: ['hover', 'drag-one'],
      sceneIds: ['mixed-1506'],
      onProgress: (target, index, total) =>
        calls.push({ target, index, total }),
    });
    expect(calls).toEqual([
      { target: { script: 'hover', scene: 'mixed-1506' }, index: 1, total: 2 },
      {
        target: { script: 'drag-one', scene: 'mixed-1506' },
        index: 2,
        total: 2,
      },
    ]);
    expect(
      new Set(results.map((record) => `${record.script}|${record.scene}`)),
    ).toEqual(new Set(['hover|mixed-1506', 'drag-one|mixed-1506']));
    for (const script of ['hover', 'drag-one']) {
      const rows = results.filter((record) => record.script === script);
      const phases = new Set(rows.map((record) => record.phase));
      expect(phases.size, script).toBeGreaterThan(0);
      for (const phase of phases) {
        expect(
          new Set(
            rows
              .filter((record) => record.phase === phase)
              .map((record) => record.metric),
          ),
        ).toEqual(new Set(PERF_METRICS));
      }
    }
    expect(timing).toBeUndefined();

    const twice = await runAll({
      scriptIds: ['hover'],
      sceneIds: ['mixed-1506'],
      repeat: 2,
    });
    expect(twice.timing).toHaveLength(1);
    expect(twice.timing![0]).toMatchObject({
      script: 'hover',
      scene: 'mixed-1506',
      iterations: 2,
    });
    expect(twice.timing![0]!.totalMs).toBeGreaterThan(0);
    expect(twice.timing![0]!.meanMs).toBeCloseTo(
      twice.timing![0]!.totalMs / 2,
      5,
    );
    expect(twice.results).toEqual(
      results.filter((record) => record.script === 'hover'),
    );
  });

  it("defaults to a script's own declared scene when none is given", async () => {
    // drag-one.json bakes `"scene": "mixed-1506"` — see scripts/drag-one.json.
    const { results } = await runAll({ scriptIds: ['drag-one'] });
    expect(new Set(results.map((r) => r.scene))).toEqual(
      new Set(['mixed-1506']),
    );
  });

  it('rejects an unknown script id before booting anything', async () => {
    await expect(runAll({ scriptIds: ['does-not-exist'] })).rejects.toThrow(
      /no script "does-not-exist\.json"/,
    );
  });

  it('rejects an unknown scene id before booting anything', async () => {
    await expect(
      runAll({ scriptIds: ['hover'], sceneIds: ['not-a-real-scene'] }),
    ).rejects.toThrow(/unknown scene id "not-a-real-scene"/);
  });
});
