import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { compare } from '../../src/ci/compare';
import {
  COMMENT_MARKER,
  extractEmbeddedResults,
  renderComment,
  type CommentBaseline,
} from '../../src/ci/comment';
import { PERF_HARNESS_VERSION } from '../../src/version';
import {
  PERF_METRICS,
  type MeasuredPerfResult,
  type PerfResult,
  type UnavailablePerfResult,
} from '../../src/metrics/result';

/** Builds a raw `<!-- perf-bot-results:... -->` line from an arbitrary
 *  payload — lets a test embed a wrong version or shape without going
 *  through `renderComment`, which always stamps the running version. */
function embedRaw(payload: unknown): string {
  const b64 = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')).toString(
    'base64',
  );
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

const unavailableRec = (
  over: Partial<UnavailablePerfResult> = {},
): UnavailablePerfResult => ({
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
  baseline: {
    kind: 'merge-base',
    sha: 'abc1234',
    distance: 0,
  } as CommentBaseline,
  timing: null,
  headResults: [] as PerfResult[],
};

/** Slices off everything before the first `<details>` — a reader sees this
 *  much without expanding anything. */
function visiblePrefix(md: string): string {
  const i = md.indexOf('<details>');
  return i === -1 ? md : md.slice(0, i);
}

// The four metrics `collect.ts`'s `UNAVAILABLE_METRICS` always reports as
// unavailable — see result.ts / result's `UnavailablePerfResult` doc comment.
const ALWAYS_UNAVAILABLE = new Set([
  'geometryPatches',
  'geometryPasses',
  'dirtyNodes',
  'dirtyTouches',
  'programLiveVisible',
  'programEffectBakes',
]);

describe('renderComment', () => {
  it('says "nothing got slower" and shows no table when nothing regressed', () => {
    const md = renderComment(base);
    expect(md).toContain('Nothing got slower.');
    expect(md).not.toContain('| Action |');
  });

  it('says so when the baseline is not the exact merge base', () => {
    const md = renderComment({
      ...base,
      baseline: { kind: 'merge-base', sha: 'abc1234', distance: 3 },
    });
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
    const md = renderComment({
      ...base,
      baseline: { kind: 'main-tip', sha: 'newmain9' },
    });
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
    const many = compare(
      [],
      Array.from({ length: 40 }, (_, i) => rec({ metric: `m${i}`, value: i })),
    );
    const md = renderComment({
      ...base,
      comparison: many,
      baseline: { kind: 'none' },
    });
    expect(md).not.toContain('| Action |');
    expect(md).toContain(
      '40 measurements recorded; nothing to compare against yet.',
    );
    expect(md.length).toBeLessThan(2000);
  });

  it('marks timing as not compared, with no delta, ratio, or emoji', () => {
    const md = renderComment({
      ...base,
      timing: [{ label: 'Marquee · 10k', totalMs: 4200 }],
    });
    expect(md).toContain('not compared');
    const timingBlock = md.slice(md.indexOf('<summary>Timing'));
    expect(timingBlock).not.toMatch(/[🔺✅❌]/u);
    expect(timingBlock).not.toContain('%');
  });

  it('round-trips the embedded results, including an unavailable record', () => {
    const results: PerfResult[] = [
      rec({ scene: 'mixed-4506', value: 5 }),
      unavailableRec({ scene: 'mixed-4506' }),
    ];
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

  it('uses SCRIPT_LABELS for the action column, falling back to the raw id', () => {
    const known = compare([rec({ value: 100 })], [rec({ value: 120 })]);
    expect(renderComment({ ...base, comparison: known })).toContain(
      'a marquee drag selecting elements on the canvas',
    );

    const unknown = compare(
      [rec({ value: 100, script: 'totally-unknown-script' })],
      [rec({ value: 120, script: 'totally-unknown-script' })],
    );
    expect(renderComment({ ...base, comparison: unknown })).toContain(
      'totally-unknown-script',
    );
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
    const comparison = compare(
      [],
      [rec({ metric: 'chromeBytes', label: 'interface data (chrome)' })],
    );
    const md = renderComment({ ...base, comparison });
    expect(md).toContain('interface data (chrome)');
    // A brand-new metric has nothing to have gone UP from, so it sits with
    // everything else that is not a regression, not in the visible table.
    expect(visiblePrefix(md)).not.toContain('interface data (chrome)');
    const row = md
      .split('\n')
      .find((line) => line.includes('interface data (chrome)'));
    expect(row).toContain('new');
  });

  // Still real information (went from unmeasured to measured), just not a
  // regression — no prior number for `12` to have grown from.
  it('still lists a metric unavailable on exactly one side — that is real information', () => {
    const comparison = compare(
      [unavailableRec()],
      [
        rec({
          metric: 'dirtyNodes',
          label: 'elements considered changed',
          value: 12,
        }),
      ],
    );
    const md = renderComment({ ...base, comparison });
    const row = md
      .split('\n')
      .find((line) => line.includes('elements considered changed'));
    expect(row).toBeDefined();
    expect(row).toContain('new');
    expect(row).toContain('12');
  });

  it('collapses to a headline plus collapsed sections when nothing regressed, even with always-unavailable metrics present', () => {
    const build = (): PerfResult[] =>
      PERF_METRICS.map((metric) =>
        ALWAYS_UNAVAILABLE.has(metric)
          ? unavailableRec({ metric, label: `${metric} label` })
          : rec({ metric, label: `${metric} label`, value: 42 }),
      );
    const comparison = compare(build(), build());
    expect(comparison.deltas).toHaveLength(0);
    expect(comparison.unchanged).toBe(
      PERF_METRICS.length - ALWAYS_UNAVAILABLE.size,
    );
    expect(comparison.notMeasured).toBe(ALWAYS_UNAVAILABLE.size);

    const md = renderComment({ ...base, comparison });
    expect(md).toContain('Nothing got slower.');
    expect(md).not.toContain('| Action |');
    expect(md).toContain(
      `${PERF_METRICS.length - ALWAYS_UNAVAILABLE.size} measurements unchanged.`,
    );
    expect(md).toContain(
      `${ALWAYS_UNAVAILABLE.size} metrics are not measured by this harness.`,
    );
  });

  // --- Redesigned layout ---------------------------------------------------

  it('shows a regressed row in the visible section while an improved row stays collapsed', () => {
    const comparison = compare(
      [
        rec({ metric: 'deltaBytes', label: 'worse metric', value: 100 }),
        rec({ metric: 'chromeBytes', label: 'better metric', value: 100 }),
      ],
      [
        rec({ metric: 'deltaBytes', label: 'worse metric', value: 101 }),
        rec({ metric: 'chromeBytes', label: 'better metric', value: 90 }),
      ],
    );
    const md = renderComment({ ...base, comparison });

    expect(md).toContain('**1 action got more expensive.**');
    const visible = visiblePrefix(md);
    expect(visible).toContain('worse metric');
    expect(visible).not.toContain('better metric');
    // The improvement is still present somewhere — just behind the triangle.
    expect(md).toContain('better metric');
  });

  // A one-count move is a regression: these are deterministic work counts,
  // so there is no noise for a threshold to absorb.
  it('treats even a one-count increase as a visible regression', () => {
    const comparison = compare([rec({ value: 100 })], [rec({ value: 101 })]);
    const md = renderComment({ ...base, comparison });
    expect(visiblePrefix(md)).toContain('data sent to the renderer');
    expect(visiblePrefix(md)).toContain('100 → 101');
  });

  // R-E: a percentage of zero is undefined, but 0 -> positive is exactly the
  // shape of an accidental O(n) this harness exists to catch, and its `null`
  // ratio must not make it fall through and disappear.
  it('shows a counter that grew from exactly zero as a visible regression with no percentage', () => {
    const comparison = compare([rec({ value: 0 })], [rec({ value: 500 })]);
    const md = renderComment({ ...base, comparison });
    expect(md).toContain('**1 action got more expensive.**');
    expect(visiblePrefix(md)).toContain('cold 0 → 500');
    expect(visiblePrefix(md)).not.toContain('%');
  });

  it('collapses a group whose phases disagree into one row carrying every phase', () => {
    const comparison = compare(
      [rec({ phase: 'cold', value: 100 }), rec({ phase: 'warm', value: 100 })],
      [rec({ phase: 'cold', value: 80 }), rec({ phase: 'warm', value: 150 })],
    );
    const md = renderComment({ ...base, comparison });
    const visible = visiblePrefix(md);

    // One row for the group — not two.
    const occurrences = visible.split('data sent to the renderer').length - 1;
    expect(occurrences).toBe(1);
    expect(visible).toContain('cold 100 → 80');
    expect(visible).toContain('warm 100 → 150');

    // Phases stack on their own lines. A raw newline would end the table, so
    // the break has to be `<br>` and the row has to stay a single line.
    const row = visible
      .split('\n')
      .find((line) => line.includes('data sent to the renderer'))!;
    expect(row).toMatch(/cold 100 → 80[^|]*<br>warm 100 → 150/);
  });

  it('orders phases setup, cold, warm, idle regardless of the order deltas arrive in', () => {
    const comparison = compare(
      [
        rec({ phase: 'idle', value: 50 }),
        rec({ phase: 'warm', value: 50 }),
        rec({ phase: 'cold', value: 50 }),
        rec({ phase: 'setup', value: 50 }),
      ],
      [
        rec({ phase: 'idle', value: 60 }),
        rec({ phase: 'warm', value: 60 }),
        rec({ phase: 'cold', value: 60 }),
        rec({ phase: 'setup', value: 60 }),
      ],
    );
    const md = renderComment({ ...base, comparison });
    const row = visiblePrefix(md)
      .split('\n')
      .find((line) => line.includes('data sent to the renderer'))!;

    const setupIndex = row.indexOf('setup');
    const coldIndex = row.indexOf('cold');
    const warmIndex = row.indexOf('warm');
    const idleIndex = row.indexOf('idle');
    expect(setupIndex).toBeGreaterThan(-1);
    expect(setupIndex).toBeLessThan(coldIndex);
    expect(coldIndex).toBeLessThan(warmIndex);
    expect(warmIndex).toBeLessThan(idleIndex);
  });

  it('names the scene only when the same script appears under more than one scene', () => {
    const comparison = compare(
      [
        rec({ scene: 'mixed-1506', script: 'hover', value: 100 }),
        rec({ scene: 'mixed-4506', script: 'hover', value: 100 }),
        rec({ scene: 'mixed-1506', script: 'resize', value: 100 }),
      ],
      [
        rec({ scene: 'mixed-1506', script: 'hover', value: 200 }),
        rec({ scene: 'mixed-4506', script: 'hover', value: 300 }),
        rec({ scene: 'mixed-1506', script: 'resize', value: 200 }),
      ],
    );
    const md = renderComment({ ...base, comparison });
    const visible = visiblePrefix(md);

    // hover spans two scenes in this comment — both rows are distinguishable.
    expect(visible).toContain('mixed-1506');
    expect(visible).toContain('mixed-4506');
    // resize appears under exactly one scene here — no noise added.
    const resizeLine = visible
      .split('\n')
      .find((line) => line.includes('resizing a selected element'));
    expect(resizeLine).toBeDefined();
    expect(resizeLine).not.toContain('mixed-1506');
    expect(resizeLine).not.toContain('mixed-4506');
  });

  it('formats compactly at and above the 10,000 boundary, exactly below it', () => {
    const comparison = compare(
      [
        rec({ metric: 'deltaBytes', label: 'small metric', value: 9_999 }),
        rec({ metric: 'chromeBytes', label: 'big metric', value: 2_678_827 }),
      ],
      [
        rec({ metric: 'deltaBytes', label: 'small metric', value: 10_000 }),
        rec({ metric: 'chromeBytes', label: 'big metric', value: 9_674_220 }),
      ],
    );
    const md = renderComment({ ...base, comparison });
    const visible = visiblePrefix(md);

    // Below 10,000: exact.
    expect(visible).toContain('9999 → 10.0K');
    // At/above 10,000: three significant digits, unit-suffixed.
    expect(visible).toContain('2.68M → 9.67M');
  });

  it('the no-regression comment is short and has no visible table', () => {
    const comparison = compare([rec({ value: 100 })], [rec({ value: 100 })]);
    const md = renderComment({ ...base, comparison });

    expect(md).toContain('Nothing got slower.');
    expect(visiblePrefix(md)).not.toContain('|');
    // Everything else is reachable, just collapsed.
    expect(md).toContain('<details>');
  });

  it("keeps a realistic full-run embed under GitHub's comment limit", () => {
    const scripts = ['drag-many', 'drag-one', 'draw-rect', 'hover', 'idle'];
    const phases = [
      'cold',
      'warm',
      'settle',
      'tail1',
      'tail2',
      'tail3',
      'tail4',
    ];
    const results: PerfResult[] = [];
    let i = 0;
    for (const script of scripts) {
      for (const phase of phases) {
        for (const metric of PERF_METRICS) {
          i += 1;
          results.push(
            ALWAYS_UNAVAILABLE.has(metric)
              ? unavailableRec({
                  script,
                  phase,
                  metric,
                  label: `${metric} label`,
                })
              : rec({
                  script,
                  phase,
                  metric,
                  label: `${metric} label`,
                  value: i * 7,
                }),
          );
        }
      }
    }
    expect(results).toHaveLength(
      scripts.length * phases.length * PERF_METRICS.length,
    );

    const md = renderComment({ ...base, headResults: results });
    expect(md.length).toBeLessThanOrEqual(65_536);
    expect(extractEmbeddedResults(md)).toEqual(results);
  });

  it('drops the embedded block and says so when the comment would exceed the limit', () => {
    // High-entropy per-record ids so gzip can't collapse this the way the
    // realistic run's repetitive values do — forces the size past the limit.
    const results: PerfResult[] = Array.from({ length: 6000 }, () =>
      rec({ scene: `mixed-${randomUUID()}` }),
    );

    const md = renderComment({ ...base, headResults: results });
    expect(md.length).toBeLessThanOrEqual(65_536);
    expect(md).toContain('omitted');
    expect(md).not.toContain('perf-bot-results:');
    expect(extractEmbeddedResults(md)).toBeNull();
  });
});
