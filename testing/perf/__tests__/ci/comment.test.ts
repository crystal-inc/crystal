import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { compare } from '../../src/ci/compare';
import { COMMENT_MARKER, extractEmbeddedResults, renderComment, type CommentBaseline } from '../../src/ci/comment';
import { PERF_HARNESS_VERSION } from '../../src/version';
import { PERF_METRICS, type MeasuredPerfResult, type PerfResult, type UnavailablePerfResult } from '../../src/metrics/result';

/** Builds a raw `<!-- perf-bot-results:... -->` line from an arbitrary
 *  payload — lets a test embed a wrong version or shape without going
 *  through `renderComment`, which always stamps the running version. */
function embedRaw(payload: unknown): string {
  const b64 = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')).toString('base64');
  return `<!-- perf-bot-results:${b64} -->`;
}

const rec = (over: Partial<MeasuredPerfResult> = {}): MeasuredPerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'deltaBytes',
  label: 'data sent to the renderer',
  value: 100,
  unit: 'bytes',
  lowerIsBetter: true,
  unavailable: false,
  ...over,
});

const unavailableRec = (over: Partial<UnavailablePerfResult> = {}): UnavailablePerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'dirtyNodes',
  label: 'elements considered changed',
  unit: 'count',
  lowerIsBetter: true,
  value: null,
  unavailable: true,
  reason: 'not readable from outside the engine',
  ...over,
});

const base = {
  comparison: { deltas: [], unchanged: 41, notMeasured: 0 },
  baseline: { kind: 'merge-base', sha: 'abc1234', distance: 0 } as CommentBaseline,
  timing: null,
  headResults: [] as PerfResult[],
};

// The four metrics `collect.ts`'s `UNAVAILABLE_METRICS` always reports as
// unavailable — see result.ts / result's `UnavailablePerfResult` doc comment.
const ALWAYS_UNAVAILABLE = new Set(['geometryPatches', 'geometryPasses', 'dirtyNodes', 'dirtyTouches']);

describe('renderComment', () => {
  it('collapses to one line when nothing moved', () => {
    const md = renderComment(base);
    expect(md).toContain('no change (41 measurements)');
    expect(md).not.toContain('| Action |');
  });

  it('says so when the baseline is not the exact merge base', () => {
    const md = renderComment({ ...base, baseline: { kind: 'merge-base', sha: 'abc1234', distance: 3 } });
    expect(md).toContain('3 commits back');
    expect(md).toContain('abc1234');
  });

  // Spec §6 "the baseline is named". The distance-0 case once printed no
  // provenance line at all, which made the main-tip case below invisible.
  it('names the baseline even at the exact merge base', () => {
    const md = renderComment(base);
    expect(md).toContain('abc1234');
    expect(md).toContain('exact merge base');
  });

  it('says the baseline MOVED, and to what, when re-diffed against the main tip', () => {
    const md = renderComment({ ...base, baseline: { kind: 'main-tip', sha: 'newmain9' } });
    expect(md).toContain('newmain9');
    expect(md).toMatch(/baseline moved/i);
    expect(md).toContain('not this pull request');
    // Never asserts the merge-base basis it does not have.
    expect(md).not.toContain('exact merge base');
    expect(md).not.toContain('back from the merge base');
  });

  it('says there is nothing to compare against when no baseline exists', () => {
    const md = renderComment({ ...base, baseline: { kind: 'none' } });
    expect(md).toContain('No baseline found');
  });

  // Measured on PR #161's first live run: every metric rendered as a "new" row,
  // 385 of them, 59,415 chars — 91% of GitHub's 65,536 limit.
  it('renders no table at all when there is no baseline', () => {
    const many = compare([], Array.from({ length: 40 }, (_, i) => rec({ metric: `m${i}`, value: i })));
    const md = renderComment({ ...base, comparison: many, baseline: { kind: 'none' } });
    expect(md).not.toContain('| Action |');
    expect(md).toContain('40 measurements recorded; nothing to compare against yet.');
    expect(md.length).toBeLessThan(2000);
  });

  it('pluralizes the unchanged count', () => {
    const one = compare([rec({ value: 100 })], [rec({ value: 120 })]);
    expect(renderComment({ ...base, comparison: { ...one, unchanged: 1 } })).toContain('1 measurement unchanged.');
    expect(renderComment({ ...base, comparison: { ...one, unchanged: 2 } })).toContain('2 measurements unchanged.');
  });

  it('marks timing as not compared, with no delta, ratio, or emoji', () => {
    const md = renderComment({ ...base, timing: [{ label: 'Marquee · 10k', totalMs: 4200 }] });
    expect(md).toContain('not compared');
    const timingBlock = md.slice(md.indexOf('<summary>Timing'));
    expect(timingBlock).not.toMatch(/[🔺✅❌]/u);
    expect(timingBlock).not.toContain('%');
  });

  it('round-trips the embedded results, including an unavailable record', () => {
    const results: PerfResult[] = [rec({ scene: 'mixed-4506', value: 5 }), unavailableRec({ scene: 'mixed-4506' })];
    const md = renderComment({ ...base, headResults: results });
    expect(md).toContain(COMMENT_MARKER);
    expect(extractEmbeddedResults(md)).toEqual(results);
  });

  it('returns null for a comment with no embedded block', () => {
    expect(extractEmbeddedResults('hello')).toBeNull();
  });

  it('returns null when the embedded harnessVersion does not match the running version', () => {
    const wrongVersion = PERF_HARNESS_VERSION + 1;
    const comment = `${COMMENT_MARKER}\n\n${embedRaw({ harnessVersion: wrongVersion, results: [rec()] })}\n`;
    expect(extractEmbeddedResults(comment)).toBeNull();
  });

  it('returns null for a structurally wrong record even at the right version', () => {
    const comment = `${COMMENT_MARKER}\n\n${embedRaw({ harnessVersion: PERF_HARNESS_VERSION, results: [{ target: 'node-headless', value: 5 }] })}\n`;
    expect(extractEmbeddedResults(comment)).toBeNull();
  });

  it('lists a sub-threshold move without flagging it', () => {
    const comparison = compare([rec({ value: 100 })], [rec({ value: 101 })]);
    const md = renderComment({ ...base, comparison });
    expect(md).toContain('data sent to the renderer');
    expect(md).not.toMatch(/🔺/u);
  });

  it('flags a move beyond the threshold', () => {
    const comparison = compare([rec({ value: 100 })], [rec({ value: 120 })]);
    const md = renderComment({ ...base, comparison });
    expect(md).toMatch(/🔺/u);
  });

  it('uses SCRIPT_LABELS for the action column, falling back to the raw id', () => {
    const known = compare([rec({ value: 100 })], [rec({ value: 120 })]);
    expect(renderComment({ ...base, comparison: known })).toContain(
      'a marquee drag selecting elements on the canvas',
    );

    const unknown = compare(
      [rec({ value: 100, script: 'totally-unknown-script' })],
      [rec({ value: 120, script: 'totally-unknown-script' })],
    );
    expect(renderComment({ ...base, comparison: unknown })).toContain('totally-unknown-script');
  });

  // A metric unavailable on both sides carries no information — it must not
  // become a table row, only a one-line footnote (see compare.ts's `notMeasured`).
  it('does not list a metric unavailable on both sides — reports it as a footnote instead', () => {
    const comparison = compare([unavailableRec()], [unavailableRec()]);
    const md = renderComment({ ...base, comparison });
    expect(md).not.toContain('| Action |');
    expect(md).not.toContain('elements considered changed');
    expect(md).toContain('1 metric is not measured by this harness.');
  });

  it('shows new, not a number, for a metric that only exists on head', () => {
    const comparison = compare([], [rec({ metric: 'chromeBytes', label: 'interface data (chrome)' })]);
    const md = renderComment({ ...base, comparison });
    const row = md.split('\n').find((line) => line.includes('interface data (chrome)'));
    expect(row).toContain('new');
  });

  it('still lists a metric unavailable on exactly one side — that is real information', () => {
    const comparison = compare([unavailableRec()], [rec({ metric: 'dirtyNodes', label: 'elements considered changed', value: 12 })]);
    const md = renderComment({ ...base, comparison });
    const row = md.split('\n').find((line) => line.includes('elements considered changed'));
    expect(row).toBeDefined();
    expect(row).toContain('unavailable'); // before column: was unavailable
    expect(row).toContain('12'); // after column: now measured
  });

  // The realistic case: 4 metrics per phase are always unavailable in this
  // harness, so "collapses to one line" has to survive them being present.
  it('collapses to one line when nothing moved, even with always-unavailable metrics present', () => {
    const build = (): PerfResult[] =>
      PERF_METRICS.map((metric) =>
        ALWAYS_UNAVAILABLE.has(metric)
          ? unavailableRec({ metric, label: `${metric} label` })
          : rec({ metric, label: `${metric} label`, value: 42 }),
      );
    const comparison = compare(build(), build());
    expect(comparison.deltas).toHaveLength(0);
    expect(comparison.unchanged).toBe(PERF_METRICS.length - ALWAYS_UNAVAILABLE.size);
    expect(comparison.notMeasured).toBe(ALWAYS_UNAVAILABLE.size);

    const md = renderComment({ ...base, comparison });
    expect(md).toContain(`no change (${PERF_METRICS.length - ALWAYS_UNAVAILABLE.size} measurements)`);
    expect(md).not.toContain('| Action |');
    expect(md).toContain(`${ALWAYS_UNAVAILABLE.size} metrics are not measured by this harness.`);
  });


  it('keeps a realistic 525-record embed under GitHub\'s comment limit', () => {
    const scripts = ['drag-many', 'drag-one', 'draw-rect', 'hover', 'idle'];
    const phases = ['cold', 'warm', 'settle', 'tail1', 'tail2', 'tail3', 'tail4'];
    const results: PerfResult[] = [];
    let i = 0;
    for (const script of scripts) {
      for (const phase of phases) {
        for (const metric of PERF_METRICS) {
          i += 1;
          results.push(
            ALWAYS_UNAVAILABLE.has(metric)
              ? unavailableRec({ script, phase, metric, label: `${metric} label` })
              : rec({ script, phase, metric, label: `${metric} label`, value: i * 7 }),
          );
        }
      }
    }
    expect(results).toHaveLength(525);

    const md = renderComment({ ...base, headResults: results });
    expect(md.length).toBeLessThanOrEqual(65_536);
    expect(extractEmbeddedResults(md)).toEqual(results);
  });

  it('drops the embedded block and says so when the comment would exceed the limit', () => {
    // High-entropy per-record ids so gzip can't collapse this the way the
    // realistic run's repetitive values do — forces the size past the limit.
    const results: PerfResult[] = Array.from({ length: 6000 }, () => rec({ scene: `mixed-${randomUUID()}` }));

    const md = renderComment({ ...base, headResults: results });
    expect(md.length).toBeLessThanOrEqual(65_536);
    expect(md).toContain('omitted');
    expect(md).not.toContain('perf-bot-results:');
    expect(extractEmbeddedResults(md)).toBeNull();
  });
});
