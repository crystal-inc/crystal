/**
 * Diffs a HEAD perf run against the nearest recorded baseline and writes
 * the rendered PR comment markdown. Plain node process — no jsdom, no
 * product. See the commit message for the full design rationale.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { CliArgsError } from '../src/cli/args';
import {
  parseCompareArgs,
  USAGE,
  type CompareCliArgs,
} from '../src/cli/compareArgs';
import type { PerfCliOutput } from '../src/cli/output';
import type { TimingResult } from '../src/cli/runAll';
import {
  baselinePath,
  findNearestBaseline,
  parseBaseline,
  type BaselineRecord,
} from '../src/ci/baselineStore';
import { compare } from '../src/ci/compare';
import { renderComment, type CommentBaseline } from '../src/ci/comment';
import { SCRIPT_LABELS } from '../src/script/scriptLabels';

/** The harness's own `--json` output is `{ target, harnessVersion, results,
 *  timing? }` (`src/cli/output.ts`'s `buildOutput`) — never a bare array. */
function readHeadOutput(path: string): PerfCliOutput {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new CliArgsError(
      `--head ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !Array.isArray((raw as { results?: unknown }).results)
  ) {
    throw new CliArgsError(
      `--head ${path}: expected { target, harnessVersion, results: [...] }, got ${JSON.stringify(raw)}`,
    );
  }
  return raw as PerfCliOutput;
}

interface ResolvedBaseline {
  sha: string;
  distance: number;
  /** `null` when the file exists but `parseBaseline` refused it — malformed,
   *  or written by another harness version. Reported on stderr and treated as
   *  no baseline: either way there is no usable basis to diff against. */
  record: BaselineRecord | null;
  unusableReason: string | null;
}

/** Nearest candidate with a file (existence check only, never a git call);
 *  `null` means none do — the ordinary "nothing recorded yet" state. */
function resolveBaseline(
  baselinesDir: string | null,
  candidates: string[],
): ResolvedBaseline | null {
  if (baselinesDir === null || candidates.length === 0) return null;

  const found = findNearestBaseline(candidates, (sha) =>
    existsSync(join(baselinesDir, baselinePath(sha))),
  );
  if (found === null) return null;

  const filePath = join(baselinesDir, baselinePath(found.sha));
  try {
    const record = parseBaseline(readFileSync(filePath, 'utf8'));
    return {
      sha: found.sha,
      distance: found.distance,
      record,
      unusableReason: null,
    };
  } catch (err) {
    return {
      sha: found.sha,
      distance: found.distance,
      record: null,
      unusableReason: err instanceof Error ? err.message : String(err),
    };
  }
}

function renderTiming(
  timing: TimingResult[] | undefined,
): { label: string; totalMs: number }[] | null {
  if (!timing || timing.length === 0) return null;
  return timing.map((t) => ({
    label: `${SCRIPT_LABELS[t.script] ?? t.script} · ${t.scene}`,
    totalMs: t.totalMs,
  }));
}

/** Inserts a loud, distinct warning right under the heading `renderComment`
 *  always emits — a genuine fetch failure must never read like the ordinary
 *  "no baseline found" text right below it. */
function withFetchErrorBanner(
  markdown: string,
  message: string | null,
): string {
  if (message === null) return markdown;
  return markdown.replace(
    '## Performance\n\n',
    `## Performance\n\n> **Baseline fetch failed:** ${message}\n\n`,
  );
}

async function main(): Promise<void> {
  let args: CompareCliArgs;
  try {
    args = parseCompareArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof CliArgsError ? err.message : String(err));
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (args.head === null || args.out === null) {
    console.error('--head and --out are required');
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }
  const headPath = args.head;
  const outPath = args.out;

  let head: PerfCliOutput;
  try {
    head = readHeadOutput(headPath);
  } catch (err) {
    console.error(err instanceof CliArgsError ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  const resolved = resolveBaseline(args.baselinesDir, args.candidates);
  if (resolved !== null && resolved.unusableReason !== null) {
    console.error(
      `[compare] baseline ${resolved.sha} (distance ${resolved.distance}) is unusable: ${resolved.unusableReason} — treating as no baseline found`,
    );
  }

  const baselineResults = resolved?.record?.results ?? [];
  const comparison = compare(baselineResults, head.results);

  const baseline: CommentBaseline = resolved?.record
    ? { kind: 'merge-base', sha: resolved.sha, distance: resolved.distance }
    : { kind: 'none' };

  const markdown = withFetchErrorBanner(
    renderComment({
      comparison,
      baseline,
      timing: renderTiming(head.timing),
      headResults: head.results,
    }),
    args.baselineError,
  );

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, markdown, 'utf8');
  console.error(`[compare] wrote ${outPath}`);
}

await main();
