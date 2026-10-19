import { expect, it } from 'vitest';
import { runAll } from '../src/cli/runAll';
import { buildOutput } from '../src/cli/output';
import { compare } from '../src/ci/compare';
import { extractEmbeddedResults, renderComment } from '../src/ci/comment';
import { PERF_METRICS } from '../src/metrics/result';
import { PERF_HARNESS_VERSION } from '../src/version';

it('compares complete 10k release work as ordinary counters and times releases only when requested', async () => {
  const run = await runAll({ scriptIds: ['drag-all'] });
  expect(run.releaseTiming).toBeUndefined();
  const output = buildOutput(PERF_HARNESS_VERSION, run);
  expect(output.releaseTiming).toBeUndefined();

  for (const phase of ['cold-release', 'warm-release']) {
    const release = run.results.filter((r) => r.phase === phase);
    expect(release.map((r) => r.metric)).toEqual([...PERF_METRICS]);
    expect(release.every((r) => r.unit === 'count' || r.unit === 'bytes')).toBe(
      true,
    );
    expect(release.find((r) => r.metric === 'deltaRecords')).toMatchObject({
      value: 10_005,
      unavailable: false,
    });
    const gesture = phase.replace('-release', '');
    const writes = run.results
      .filter(
        (r) =>
          r.metric === 'deltaRecords' &&
          (r.phase === gesture || r.phase === `${gesture}-settle`),
      )
      .reduce((sum, r) => sum + (r.unavailable ? 0 : r.value), 0);
    expect(writes).toBe(10_005);
  }

  const comment = renderComment({
    comparison: compare(
      run.results.filter((r) => !r.phase.endsWith('-release')),
      run.results,
    ),
    baseline: { kind: 'merge-base', sha: 'before-release-window', distance: 0 },
    timing: null,
    headResults: output.results,
  });
  expect(extractEmbeddedResults(comment)).toEqual(run.results);
  expect(comment).toContain('cold-release new 10.0K');
  expect(comment).toContain('warm-release new 10.0K');
  expect(comment).not.toContain('Release ms');
  expect(comment).not.toContain('HEAD only');

  // Exercise the same CLI timing switch on the smaller scene, without a second
  // expensive 10k fixture. The release-window mechanism must be scene-agnostic.
  const timed = await runAll({
    scriptIds: ['drag-all'],
    sceneIds: ['mixed-1506'],
    repeat: 1,
  });
  expect(timed.releaseTiming?.map((s) => s.phase)).toEqual(['cold', 'warm']);
  for (const sample of timed.releaseTiming!) {
    expect(sample.selectedCount).toBeGreaterThan(0);
    expect(sample.elapsedMs).toBeGreaterThan(0);
    expect(Number.isFinite(sample.elapsedMs)).toBe(true);
    expect(
      timed.results.find(
        (r) =>
          r.phase === `${sample.phase}-release` && r.metric === 'deltaRecords',
      ),
    ).toMatchObject({ value: sample.selectedCount });
  }
}, 60_000);
