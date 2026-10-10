import { expect, it } from 'vitest';
import { runAll } from '../src/cli/runAll';
import { buildOutput } from '../src/cli/output';
import { extractEmbeddedReleaseTiming, renderComment } from '../src/ci/comment';
import { PERF_HARNESS_VERSION } from '../src/version';

it('reports both complete 10k drag releases without hiding the final position writes', async () => {
  const run = await runAll({ scriptIds: ['drag-all'] });
  expect(run.releaseTiming).toHaveLength(2);
  expect(run.releaseTiming!.map(({ phase }) => phase)).toEqual([
    'cold',
    'warm',
  ]);
  for (const sample of run.releaseTiming!) {
    expect(sample.selectedCount).toBe(10_005);
    expect(sample.scene).toBe('mixed-15006');
    expect(sample.elapsedMs).toBeGreaterThan(0);
    expect(Number.isFinite(sample.elapsedMs)).toBe(true);
    const writes = run.results
      .filter(
        (r) =>
          r.metric === 'deltaRecords' &&
          (r.phase === sample.phase || r.phase === `${sample.phase}-settle`),
      )
      .reduce((sum, r) => sum + (r.unavailable ? 0 : r.value), 0);
    expect(writes).toBe(10_005);
  }
  const output = buildOutput(PERF_HARNESS_VERSION, run);
  expect(output.releaseTiming).toEqual(run.releaseTiming);
  const comment = renderComment({
    comparison: { deltas: [], unchanged: 0, notMeasured: 0 },
    baseline: { kind: 'none' },
    timing: null,
    headResults: run.results,
    releaseTiming: output.releaseTiming,
  });
  expect(extractEmbeddedReleaseTiming(comment)).toEqual(run.releaseTiming);
  expect(comment).toContain('10k drag release');
  expect(comment).toContain('pointerup');
  expect(comment).toContain('10,005');
  expect(comment).toContain('GPU');
}, 60_000);
