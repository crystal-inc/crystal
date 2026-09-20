/**
 * The pull-request workflow's comparison step: read HEAD's perf results,
 * pick the nearest recorded baseline from a directory the workflow has
 * already materialized, diff the two, and write the rendered markdown a bot
 * posts as a pull-request comment.
 *
 * Deliberately a PLAIN NODE process — no jsdom, no `@repo/product`, no git
 * subprocess. `../src/ci/*` (compare/comment/baselineStore),
 * `../src/script/scriptLabels`, and their type-only siblings are the only
 * imports, all pinned leaf-safe by `__tests__/ci/nodeBoundary.test.ts`.
 * Baseline RESOLUTION — walking commit ancestry, fetching and checking out
 * the `perf-baselines` orphan branch — is the WORKFLOW's job; this CLI only
 * picks among files it is HANDED (`--baselines-dir` + `--candidates`), via
 * `findNearestBaseline`. That split is what keeps this file testable against
 * plain fixture directories, with no real git repository involved.
 *
 * Exits 0 always once arguments are valid: a missing, distant, or malformed
 * baseline is reported (in the rendered comment and/or on stderr), never a
 * process failure — this step REPORTS on a pull request, it never blocks
 * one. Only a bad CLI invocation itself — a required flag missing, or a
 * `--head` file that cannot be read as the harness's own output shape —
 * exits nonzero, and only before any comparison work has started.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { CliArgsError } from '../src/cli/args';
import type { PerfCliOutput } from '../src/cli/output';
import type { TimingResult } from '../src/cli/runAll';
import { baselinePath, findNearestBaseline, parseBaseline, type BaselineRecord } from '../src/ci/baselineStore';
import { compare } from '../src/ci/compare';
import { renderComment } from '../src/ci/comment';
import { SCRIPT_LABELS } from '../src/script/scriptLabels';

interface CompareCliArgs {
  head: string | null;
  out: string | null;
  baselinesDir: string | null;
  /** Ancestor SHAs, nearest first — the workflow's own `git rev-list` walk,
   *  passed through rather than recomputed here. */
  candidates: string[];
  help: boolean;
}

const USAGE = `Usage: pnpm --filter @repo/perf exec tsx cli/compare.ts --head <path> --out <path> [options]

Diffs a HEAD perf run against the nearest recorded baseline and writes the
rendered pull-request comment as markdown. Exits 0 once arguments are valid —
a missing, distant, or malformed baseline is reported in the output, never a
process failure.

Options:
  --head <path>             Path to the harness's --json output
                             ({ target, harnessVersion, results, timing? }).
                             Required.
  --out <path>               Where to write the rendered markdown. Required.
  --baselines-dir <path>     Directory the orphan perf-baselines branch was
                              checked out into (holds baselines/<sha>.json,
                              per baselineStore.ts's baselinePath). Omit for
                              "no baseline found".
  --candidates <sha,sha,…>  Comma-separated ancestor SHAs, nearest first.
                             Required together with --baselines-dir; ignored
                             alone.
  -h, --help                 Show this help.
`;

function takeValue(argv: string[], flag: string, i: number): { value: string; next: number } {
  const value = argv[i + 1];
  if (value === undefined) throw new CliArgsError(`${flag} requires a value`);
  return { value, next: i + 2 };
}

function parseCompareArgs(argv: string[]): CompareCliArgs {
  let head: string | null = null;
  let out: string | null = null;
  let baselinesDir: string | null = null;
  let candidates: string[] = [];
  let help = false;

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i]!;
    switch (arg) {
      case '--help':
      case '-h':
        help = true;
        i += 1;
        break;
      case '--head': {
        const { value, next } = takeValue(argv, arg, i);
        head = value;
        i = next;
        break;
      }
      case '--out': {
        const { value, next } = takeValue(argv, arg, i);
        out = value;
        i = next;
        break;
      }
      case '--baselines-dir': {
        const { value, next } = takeValue(argv, arg, i);
        baselinesDir = value;
        i = next;
        break;
      }
      case '--candidates': {
        const { value, next } = takeValue(argv, arg, i);
        candidates = value
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        i = next;
        break;
      }
      default:
        throw new CliArgsError(`unknown flag "${arg}"`);
    }
  }

  return { head, out, baselinesDir, candidates, help };
}

/** The harness's own `--json` output is `{ target, harnessVersion, results,
 *  timing? }` (`src/cli/output.ts`'s `buildOutput`) — never a bare array. */
function readHeadOutput(path: string): PerfCliOutput {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new CliArgsError(`--head ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { results?: unknown }).results)) {
    throw new CliArgsError(`--head ${path}: expected { target, harnessVersion, results: [...] }, got ${JSON.stringify(raw)}`);
  }
  return raw as PerfCliOutput;
}

interface ResolvedBaseline {
  sha: string;
  distance: number;
  /** `null` when the winning candidate's file exists but failed to parse —
   *  distinct from no candidate existing at all (`resolveBaseline` returning
   *  `null` outright). Reported on stderr; treated as no baseline for the
   *  comparison itself, since there is nothing valid to diff against. */
  record: BaselineRecord | null;
  malformedReason: string | null;
}

/**
 * Picks the nearest candidate `findNearestBaseline` reports a file for
 * (existence only — a directory listing, never a git call) and attempts to
 * parse it. Returns `null` when no candidate has a file at all, which is the
 * ordinary "nothing recorded yet" state Task 6 Step 3 describes.
 */
function resolveBaseline(baselinesDir: string | null, candidates: string[]): ResolvedBaseline | null {
  if (baselinesDir === null || candidates.length === 0) return null;

  const found = findNearestBaseline(candidates, (sha) => existsSync(join(baselinesDir, baselinePath(sha))));
  if (found === null) return null;

  const filePath = join(baselinesDir, baselinePath(found.sha));
  try {
    const record = parseBaseline(readFileSync(filePath, 'utf8'));
    return { sha: found.sha, distance: found.distance, record, malformedReason: null };
  } catch (err) {
    return {
      sha: found.sha,
      distance: found.distance,
      record: null,
      malformedReason: err instanceof Error ? err.message : String(err),
    };
  }
}

function renderTiming(timing: TimingResult[] | undefined): { label: string; totalMs: number }[] | null {
  if (!timing || timing.length === 0) return null;
  return timing.map((t) => ({ label: `${SCRIPT_LABELS[t.script] ?? t.script} · ${t.scene}`, totalMs: t.totalMs }));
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
  if (resolved !== null && resolved.malformedReason !== null) {
    console.error(
      `[compare] baseline ${resolved.sha} (distance ${resolved.distance}) is malformed: ${resolved.malformedReason} — treating as no baseline found`,
    );
  }

  const baselineResults = resolved?.record?.results ?? [];
  const comparison = compare(baselineResults, head.results);

  const markdown = renderComment({
    comparison,
    baselineSha: resolved?.record ? resolved.sha : null,
    baselineDistance: resolved?.record ? resolved.distance : 0,
    gates: [],
    timing: renderTiming(head.timing),
    headResults: head.results,
  });

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, markdown, 'utf8');
  console.error(`[compare] wrote ${outPath}`);
}

await main();
