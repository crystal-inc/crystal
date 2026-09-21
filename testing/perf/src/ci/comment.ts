/**
 * Renders one PR comment from a `Comparison`. The head run's full
 * `PerfResult[]` rides along gzip+base64'd for a later re-diff — see
 * `extractEmbeddedResults`.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

import type { PerfResult } from '../metrics/result';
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
}

function formatValue(value: number | null): string {
  return value === null ? 'unavailable' : String(value);
}

/** `before`/`after` never render as a number or ratio when either is `null` (R-4). */
function formatChange(delta: Delta): string {
  if (delta.before === null && delta.after === null) return 'unavailable';
  if (delta.before === null) return 'new';
  if (delta.after === null) return 'unavailable';
  if (delta.ratio === null) {
    const text = `0 → ${delta.after}`;
    return delta.flagged ? `🔺 ${text}` : text;
  }
  const pct = (delta.ratio - 1) * 100;
  const sign = pct >= 0 ? '+' : '';
  const text = `${sign}${pct.toFixed(1)}%`;
  return delta.flagged ? `🔺 ${text}` : text;
}

function renderDeltaTable(deltas: readonly Delta[]): string {
  const rows = deltas.map((delta) => {
    const action = SCRIPT_LABELS[delta.script] ?? delta.script;
    return `| ${action} | ${delta.label} | ${delta.phase} | ${formatValue(delta.before)} | ${formatValue(delta.after)} | ${formatChange(delta)} |`;
  });
  return [
    '| Action | Metric | Phase | Before | After | Change |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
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

interface EmbeddedPayload {
  harnessVersion: number;
  results: PerfResult[];
}

function encodeResults(results: PerfResult[]): string {
  const payload: EmbeddedPayload = { harnessVersion: PERF_HARNESS_VERSION, results };
  return gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')).toString('base64');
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

/**
 * This block may be read back weeks later, from a comment a PAST version of
 * this renderer wrote — never trust it structurally. A version mismatch or
 * a malformed record returns `null`, same as a comment with no embed at all.
 */
function decodeResults(encoded: string): PerfResult[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const payload = parsed as Record<string, unknown>;
  if (payload.harnessVersion !== PERF_HARNESS_VERSION) return null;
  if (!Array.isArray(payload.results) || !payload.results.every(isValidPerfResult)) return null;
  return payload.results;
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
  } else if (comparison.deltas.length === 0) {
    sections.push('', `no change (${comparison.unchanged} measurements)`);
  } else {
    const n = comparison.unchanged;
    sections.push('', renderDeltaTable(comparison.deltas), '', `${n} measurement${n === 1 ? '' : 's'} unchanged.`);
  }

  // A footnote, never a table row — see `Comparison.notMeasured`'s doc comment.
  if (comparison.notMeasured > 0) {
    const n = comparison.notMeasured;
    sections.push('', `${n} metric${n === 1 ? ' is' : 's are'} not measured by this harness.`);
  }

  if (timing !== null && timing.length > 0) sections.push('', renderTiming(timing));

  return sections.join('\n');
}

/**
 * A truncated embed would deserialize into wrong numbers, which is worse
 * than none — so a too-large comment drops the whole block instead (R-1).
 */
export function renderComment(opts: RenderCommentOptions): string {
  const body = renderBody(opts);
  const embed = `${RESULTS_PREFIX}${encodeResults(opts.headResults)}${RESULTS_SUFFIX}`;
  const withEmbed = `${body}\n\n${embed}\n`;
  if (withEmbed.length <= GITHUB_COMMENT_LIMIT) return withEmbed;
  return `${body}\n\n_Embedded results omitted — the full comment would exceed GitHub's comment size limit._\n`;
}

export function extractEmbeddedResults(commentBody: string): PerfResult[] | null {
  const match = RESULTS_LINE_PATTERN.exec(commentBody);
  return match ? decodeResults(match[1]!) : null;
}
