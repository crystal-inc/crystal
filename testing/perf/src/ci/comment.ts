/**
 * Renders one PR comment from a `Comparison`. The head run's full
 * `PerfResult[]` rides along gzip+base64'd for a later re-diff — see
 * `extractEmbeddedResults`.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

import type { PerfResult, DragReleaseTiming } from '../metrics/result';
import { SCRIPT_LABELS } from '../script/scriptLabels';
import { PERF_HARNESS_VERSION } from '../version';
import type { Comparison, Delta } from './compare';

export const COMMENT_MARKER = '<!-- perf-bot -->';

/** GitHub's hard limit on an issue/PR comment body, in characters. */
const GITHUB_COMMENT_LIMIT = 65_536;

const RESULTS_PREFIX = '<!-- perf-bot-results:';
const RESULTS_SUFFIX = ' -->';
const RESULTS_LINE_PATTERN = /<!-- perf-bot-results:(\S+) -->/;

/**
 * WHICH commit the head run was compared against, and how it was chosen. A
 * union so `main-tip` cannot carry a merge-base distance it does not have —
 * that pairing is what once let the post-merge re-diff swap basis in silence.
 */
export type CommentBaseline =
  | { kind: 'none' }
  | { kind: 'merge-base'; sha: string; distance: number }
  | { kind: 'main-tip'; sha: string };

export interface RenderCommentOptions {
  comparison: Comparison;
  baseline: CommentBaseline;
  timing: { label: string; totalMs: number }[] | null;
  headResults: PerfResult[];
  releaseTiming?: DragReleaseTiming[];
}

/**
 * The only four phases a committed script ever reports — verified against
 * `scripts/*.json` — in the order a reader thinks about a gesture: before it
 * starts, the first frame, the frames after, then the quiet tail. A phase
 * outside this set (none exist today) sorts after all four rather than
 * breaking the render.
 */
const PHASE_ORDER = ['setup', 'cold', 'warm', 'idle'] as const;

function phaseRank(phase: string): number {
  const index = PHASE_ORDER.indexOf(phase as (typeof PHASE_ORDER)[number]);
  return index === -1 ? PHASE_ORDER.length : index;
}

/** A counter regressed when it went up, by any amount — these are
 *  deterministic work counts, not noisy timings, so there is no threshold to
 *  clear (see `compare.ts`'s doc comment). `before`/`after` both real is
 *  required: a brand-new or newly-unmeasured metric has nothing to have
 *  gone UP from. */
function phaseWentUp(delta: Delta): boolean {
  return delta.before !== null && delta.after !== null && delta.after > delta.before;
}

/** One (target, scene, script, metric) row — the phases that make up a
 *  single action's single counter, collapsed into one table row instead of
 *  one row per phase. */
interface DeltaGroup {
  key: string;
  script: string;
  scene: string;
  label: string;
  phases: Delta[];
  /** Any phase in this group went up — decides which section the group
   *  renders in, never a per-phase choice: the reader sees the whole action
   *  together, including the phases that improved alongside it. */
  regressed: boolean;
}

function groupDeltas(deltas: readonly Delta[]): DeltaGroup[] {
  const groups = new Map<string, DeltaGroup>();
  for (const delta of deltas) {
    const key = [delta.target, delta.scene, delta.script, delta.metric].join(' · ');
    let group = groups.get(key);
    if (!group) {
      group = { key, script: delta.script, scene: delta.scene, label: delta.label, phases: [], regressed: false };
      groups.set(key, group);
    }
    group.phases.push(delta);
    if (phaseWentUp(delta)) group.regressed = true;
  }
  for (const group of groups.values()) {
    group.phases.sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase));
  }
  return [...groups.values()];
}

/** Which scripts this comment names more than once, under different scenes
 *  — `--scene` can cross one script over several scenes, and only THEN does
 *  the scene belong in the row; naming it every time would be noise. */
function scriptsWithMultipleScenes(groups: readonly DeltaGroup[]): ReadonlySet<string> {
  const scenesByScript = new Map<string, Set<string>>();
  for (const group of groups) {
    let scenes = scenesByScript.get(group.script);
    if (!scenes) {
      scenes = new Set();
      scenesByScript.set(group.script, scenes);
    }
    scenes.add(group.scene);
  }
  const ambiguous = new Set<string>();
  for (const [script, scenes] of scenesByScript) {
    if (scenes.size > 1) ambiguous.add(script);
  }
  return ambiguous;
}

function actionLabel(group: DeltaGroup, disambiguateScene: ReadonlySet<string>): string {
  const action = SCRIPT_LABELS[group.script] ?? group.script;
  return disambiguateScene.has(group.script) ? `${action} (${group.scene})` : action;
}

/** Three significant digits at or above 10,000; the exact integer below it
 *  — that boundary is where an exact value stops being readable inline and
 *  starts being the only thing that matters (see the module doc). */
const COMPACT_UNITS: readonly (readonly [threshold: number, suffix: string])[] = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

function formatCompact(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs < 10_000) return `${sign}${abs}`;
  for (const [threshold, suffix] of COMPACT_UNITS) {
    if (abs >= threshold) {
      const scaled = abs / threshold;
      const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      return `${sign}${scaled.toFixed(digits)}${suffix}`;
    }
  }
  return `${sign}${abs}`;
}

/** One phase's contribution to a group's `Change` cell. `before`/`after`
 *  `null` never renders as a number or a ratio (R-4) — only as `unavailable`
 *  or `new`. */
function formatPhaseChange(delta: Delta): string {
  if (delta.after === null) return 'unavailable';
  if (delta.before === null) return `new ${formatCompact(delta.after)}`;
  const arrow = `${formatCompact(delta.before)} → ${formatCompact(delta.after)}`;
  if (delta.ratio === null) return arrow; // grew from exactly zero — the arrow already says it
  const pct = (delta.ratio - 1) * 100;
  const sign = pct >= 0 ? '+' : '';
  return `${arrow} ${sign}${pct.toFixed(1)}%`;
}

function renderGroupTable(groups: readonly DeltaGroup[], disambiguateScene: ReadonlySet<string>): string {
  const rows = groups.map((group) => {
    const action = actionLabel(group, disambiguateScene);
    // `<br>`, not a newline: a real line break inside a cell ends the table.
    const change = group.phases.map((delta) => `${delta.phase} ${formatPhaseChange(delta)}`).join('<br>');
    return `| ${action} | ${group.label} | ${change} |`;
  });
  return ['| Action | What | Change |', '| --- | --- | --- |', ...rows].join('\n');
}

/** Everything that is not a regression: the collapsed half of the comment.
 *  `null` when there is truly nothing to hide (no other groups, nothing
 *  unchanged, nothing unmeasured) — a `<details>` with nothing behind it is
 *  worse than no `<details>` at all. */
function renderElseSection(
  otherGroups: readonly DeltaGroup[],
  disambiguateScene: ReadonlySet<string>,
  unchanged: number,
  notMeasured: number,
): string | null {
  if (otherGroups.length === 0 && unchanged === 0 && notMeasured === 0) return null;

  const summaryParts: string[] = [];
  if (otherGroups.length > 0) {
    summaryParts.push(`${otherGroups.length} other change${otherGroups.length === 1 ? '' : 's'}`);
  }
  if (unchanged > 0) summaryParts.push(`${unchanged} unchanged`);
  if (notMeasured > 0) summaryParts.push(`${notMeasured} not measured`);

  const content: string[] = [];
  if (otherGroups.length > 0) content.push(renderGroupTable(otherGroups, disambiguateScene));
  const counts: string[] = [];
  if (unchanged > 0) counts.push(`${unchanged} measurement${unchanged === 1 ? '' : 's'} unchanged.`);
  if (notMeasured > 0) counts.push(`${notMeasured} metric${notMeasured === 1 ? ' is' : 's are'} not measured by this harness.`);
  if (counts.length > 0) {
    if (content.length > 0) content.push('');
    content.push(...counts);
  }

  return [
    '<details>',
    `<summary>${summaryParts.join(' · ')}</summary>`,
    '',
    ...content,
    '',
    '</details>',
  ].join('\n');
}

/** No delta, no ratio, no emoji, no colour — timing is a human signal, never compared. */
function renderTiming(timing: { label: string; totalMs: number }[]): string {
  const rows = timing.map((t) => `| ${t.label} | ${t.totalMs} |`);
  return [
    '<details>',
    '<summary>Timing (not compared)</summary>',
    '',
    '| Script | Total ms |',
    '| --- | --- |',
    ...rows,
    '',
    '</details>',
  ].join('\n');
}

function renderReleaseTiming(samples: DragReleaseTiming[]): string {
  return [
    '### 10k drag release · HEAD only',
    '',
    'From pointerup through the Yjs commit and deferred editor frames settling. Each row is one release, not the entire drag or scene setup. Informational wall time on this runner; not compared across runners and not a PR time-budget gate. Excludes React panels, GPU rasterization, IPC, persistence and network transport.',
    '',
    '| Scene | Phase | Selected | Release ms |',
    '| --- | --- | ---: | ---: |',
    ...samples.map(
      (s) =>
        `| ${s.scene} | ${s.phase} | ${s.selectedCount.toLocaleString('en-US')} | ${s.elapsedMs.toFixed(3)} |`,
    ),
  ].join('\n');
}

interface EmbeddedPayload {
  harnessVersion: number;
  results: PerfResult[];
  releaseTiming?: DragReleaseTiming[];
}

function encodeResults(
  results: PerfResult[],
  releaseTiming?: DragReleaseTiming[],
): string {
  const payload: EmbeddedPayload = {
    harnessVersion: PERF_HARNESS_VERSION,
    results,
    releaseTiming,
  };
  return gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')).toString(
    'base64',
  );
}

/** Every field the comparator reads, plus a coherent measured/unavailable discriminant. */
function isValidPerfResult(value: unknown): value is PerfResult {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  if (
    typeof r.target !== 'string' ||
    typeof r.scene !== 'string' ||
    typeof r.script !== 'string' ||
    typeof r.phase !== 'string' ||
    typeof r.metric !== 'string' ||
    typeof r.label !== 'string' ||
    typeof r.unit !== 'string' ||
    r.lowerIsBetter !== true
  ) {
    return false;
  }
  if (r.unavailable === false) return typeof r.value === 'number';
  if (r.unavailable === true) return r.value === null && typeof r.reason === 'string';
  return false;
}

function isValidDragReleaseTiming(value: unknown): value is DragReleaseTiming {
  if (typeof value !== 'object' || value === null) return false;
  const sample = value as Record<string, unknown>;
  return (
    typeof sample.script === 'string' &&
    typeof sample.scene === 'string' &&
    typeof sample.phase === 'string' &&
    typeof sample.selectedCount === 'number' &&
    Number.isInteger(sample.selectedCount) &&
    sample.selectedCount > 0 &&
    typeof sample.elapsedMs === 'number' &&
    Number.isFinite(sample.elapsedMs) &&
    sample.elapsedMs >= 0
  );
}

/**
 * This block may be read back weeks later, from a comment a PAST version of
 * this renderer wrote — never trust it structurally. A version mismatch or
 * a malformed record returns `null`, same as a comment with no embed at all.
 */
function decodeResults(encoded: string): EmbeddedPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8'),
    );
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const payload = parsed as Record<string, unknown>;
  if (payload.harnessVersion !== PERF_HARNESS_VERSION) return null;
  if (
    !Array.isArray(payload.results) ||
    !payload.results.every(isValidPerfResult)
  )
    return null;
  const releaseTiming =
    Array.isArray(payload.releaseTiming) &&
    payload.releaseTiming.every(isValidDragReleaseTiming)
      ? payload.releaseTiming
      : undefined;
  return {
    harnessVersion: PERF_HARNESS_VERSION,
    results: payload.results,
    releaseTiming,
  };
}

/** Spec §6: the baseline is ALWAYS named. A reader must never be unable to
 *  tell which commit a number is a delta against. */
function renderBaseline(baseline: CommentBaseline): string {
  switch (baseline.kind) {
    case 'none':
      return '_No baseline found — nothing to compare against yet._';
    case 'merge-base': {
      const n = baseline.distance;
      return n === 0
        ? `_Baseline \`${baseline.sha}\` — exact merge base._`
        : `_Baseline \`${baseline.sha}\` is ${n} commit${n === 1 ? '' : 's'} back from the merge base — the nearest ancestor with a recorded run._`;
    }
    case 'main-tip':
      return `_Baseline moved to \`${baseline.sha}\`, the new \`main\` tip — **not this pull request's merge base**, so these deltas now include whatever merged to \`main\` since. The next push re-measures against the merge base._`;
  }
}

function renderBody(opts: RenderCommentOptions): string {
  const { comparison, baseline, timing } = opts;
  const sections: string[] = [COMMENT_MARKER, '', '## Performance', '', renderBaseline(baseline)];

  // With no baseline every measured metric is a "new" row — 385 of them, 91% of
  // GitHub's comment limit, and nothing to read. The embed still carries them all,
  // so the re-diff after the first baseline lands loses nothing.
  if (baseline.kind === 'none') {
    const n = comparison.deltas.length;
    sections.push('', `${n} measurement${n === 1 ? '' : 's'} recorded; nothing to compare against yet.`);
  } else {
    const groups = groupDeltas(comparison.deltas);
    const regressedGroups = groups.filter((g) => g.regressed);
    const otherGroups = groups.filter((g) => !g.regressed);
    const disambiguateScene = scriptsWithMultipleScenes(groups);

    if (regressedGroups.length === 0) {
      sections.push('', 'Nothing got slower.');
    } else {
      const n = regressedGroups.length;
      sections.push(
        '',
        `**${n} action${n === 1 ? '' : 's'} got more expensive.**`,
        '',
        renderGroupTable(regressedGroups, disambiguateScene),
      );
    }

    const elseSection = renderElseSection(otherGroups, disambiguateScene, comparison.unchanged, comparison.notMeasured);
    if (elseSection !== null) sections.push('', elseSection);
  }

  if (timing !== null && timing.length > 0) sections.push('', renderTiming(timing));
  if (opts.releaseTiming?.length) sections.push('', renderReleaseTiming(opts.releaseTiming));

  return sections.join('\n');
}

/**
 * A truncated embed would deserialize into wrong numbers, which is worse
 * than none — so a too-large comment drops the whole block instead (R-1).
 */
export function renderComment(opts: RenderCommentOptions): string {
  const body = renderBody(opts);
  const embed = `${RESULTS_PREFIX}${encodeResults(opts.headResults, opts.releaseTiming)}${RESULTS_SUFFIX}`;
  const withEmbed = `${body}\n\n${embed}\n`;
  if (withEmbed.length <= GITHUB_COMMENT_LIMIT) return withEmbed;
  return `${body}\n\n_Embedded results omitted — the full comment would exceed GitHub's comment size limit._\n`;
}

export function extractEmbeddedResults(commentBody: string): PerfResult[] | null {
  const match = RESULTS_LINE_PATTERN.exec(commentBody);
  return match ? (decodeResults(match[1]!)?.results ?? null) : null;
}

/** Preserve HEAD's own timings when a new main baseline only re-diffs counters. */
export function extractEmbeddedReleaseTiming(
  commentBody: string,
): DragReleaseTiming[] | undefined {
  const match = RESULTS_LINE_PATTERN.exec(commentBody);
  return match ? decodeResults(match[1]!)?.releaseTiming : undefined;
}
