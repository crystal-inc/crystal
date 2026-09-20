/**
 * Renders one PR comment from a `Comparison`. The head run's full
 * `PerfResult[]` rides along gzip+base64'd for a later re-diff — see
 * `extractEmbeddedResults`.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

import type { PerfResult } from '../metrics/result';
import { SCRIPT_LABELS } from '../script/scriptLabels';
import type { Comparison, Delta } from './compare';

export const COMMENT_MARKER = '<!-- perf-bot -->';

/** GitHub's hard limit on an issue/PR comment body, in characters. */
const GITHUB_COMMENT_LIMIT = 65_536;

const RESULTS_PREFIX = '<!-- perf-bot-results:';
const RESULTS_SUFFIX = ' -->';
const RESULTS_LINE_PATTERN = /<!-- perf-bot-results:(\S+) -->/;

export interface RenderCommentOptions {
  comparison: Comparison;
  baselineSha: string | null;
  baselineDistance: number;
  gates: { label: string; expected: string; ratio: number; passed: boolean }[];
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

function renderGates(gates: RenderCommentOptions['gates']): string {
  const rows = gates.map(
    (g) => `| ${g.label} | ${g.expected} | ${g.ratio.toFixed(3)} | ${g.passed ? '✅ pass' : '❌ fail'} |`,
  );
  return [
    '<details>',
    '<summary>Scaling gates</summary>',
    '',
    '| Gate | Expected | Ratio | Result |',
    '| --- | --- | --- | --- |',
    ...rows,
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

function encodeResults(results: PerfResult[]): string {
  return gzipSync(Buffer.from(JSON.stringify(results), 'utf8')).toString('base64');
}

function decodeResults(encoded: string): PerfResult[] {
  return JSON.parse(gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8')) as PerfResult[];
}

function renderBody(opts: RenderCommentOptions): string {
  const { comparison, baselineSha, baselineDistance, gates, timing } = opts;
  const sections: string[] = [COMMENT_MARKER, '', '## Performance'];

  if (baselineSha === null) {
    sections.push('', '_No baseline found — nothing to compare against yet._');
  } else if (baselineDistance > 0) {
    const n = baselineDistance;
    sections.push(
      '',
      `_Baseline \`${baselineSha}\` is ${n} commit${n === 1 ? '' : 's'} back from the merge base — the nearest ancestor with a recorded run._`,
    );
  }

  if (comparison.deltas.length === 0) {
    sections.push('', `no change (${comparison.unchanged} measurements)`);
  } else {
    sections.push(
      '',
      renderDeltaTable(comparison.deltas),
      '',
      `${comparison.unchanged} measurements unchanged.`,
    );
  }

  // A footnote, never a table row — see `Comparison.notMeasured`'s doc comment.
  if (comparison.notMeasured > 0) {
    const n = comparison.notMeasured;
    sections.push('', `${n} metric${n === 1 ? ' is' : 's are'} not measured by this harness.`);
  }

  if (gates.length > 0) sections.push('', renderGates(gates));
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
