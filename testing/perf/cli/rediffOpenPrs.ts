/**
 * Re-renders every OPEN pull request's sticky perf comment against a
 * freshly recorded baseline — the free re-diff `perf-baseline.yml` runs
 * right after `recordBaseline.ts` and the orphan-branch publish step.
 *
 * Plain node process: no jsdom, no product, no editor boot. Everything that
 * decides WHAT changes lives in `../src/ci/rediff.ts`; this file is argv
 * parsing, the filesystem read of the baseline this run just wrote, the real
 * `gh api`-backed `GitHubCommentsApi`, and process exit-code bookkeeping —
 * the same split `cli/compare.ts` and `cli/recordBaseline.ts` already use.
 *
 * ## Why `--sha`, not `git rev-parse HEAD`
 *
 * Same reasoning as `recordBaseline.ts`: the caller (the workflow, which
 * already knows `github.sha`) states the identity explicitly, so this file
 * stays a pure function of its arguments plus the injected `gh` calls.
 *
 * ## Why the GitHub calls are shelled out through `gh api`, never a second
 * HTTP client
 *
 * `perf-pr.yml` already authenticates and calls `gh api` for the identical
 * operations (list comments, find the marker, PATCH/POST). Reusing `gh api`
 * here means one authenticated-request idiom for the whole perf CI surface,
 * not a second one reimplemented against `fetch`. `-f`, never `-F`, for the
 * comment body below: the body is a string already in memory, never a file
 * path, so it must never be eligible for `@path` expansion (see `perf-pr.yml`
 * and this task's own commit message for the defect that rule prevents).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { CliArgsError } from '../src/cli/args';
import { baselinePath, parseBaseline, type BaselineRecord } from '../src/ci/baselineStore';
import type { GitHubCommentsApi, OpenPullRequest, RawComment } from '../src/ci/rediff';
import { formatSummaryLine, rediffOpenPullRequests, summarizeOutcomes } from '../src/ci/rediff';

interface RediffCliArgs {
  sha: string | null;
  help: boolean;
}

const USAGE = `Usage: pnpm --filter @repo/perf exec tsx cli/rediffOpenPrs.ts --sha <sha>

Re-renders every open pull request's sticky perf comment against the
baseline just recorded for <sha> (read from baselines/<sha>.json, the file
cli/recordBaseline.ts writes), without running the benchmark again.

Requires GH_TOKEN (or another gh-recognized credential) and
GITHUB_REPOSITORY=<owner>/<repo> in the environment.

Options:
  --sha <sha>   The commit whose baseline this run re-diffs against. Required.
  -h, --help    Show this help.
`;

function parseRediffArgs(argv: string[]): RediffCliArgs {
  let sha: string | null = null;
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
      case '--sha': {
        const value = argv[i + 1];
        if (value === undefined) throw new CliArgsError('--sha requires a value');
        sha = value;
        i += 2;
        break;
      }
      default:
        throw new CliArgsError(`unknown flag "${arg}"`);
    }
  }

  return { sha, help };
}

function readBaseline(sha: string): BaselineRecord {
  const path = baselinePath(sha);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new Error(`could not read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return parseBaseline(text);
}

/** `spawnSync` (not `execFileSync`) so a failing `gh` call's stderr is
 *  captured for the thrown error rather than only its exit code. */
// `-f body=<markdown>` can be tens of KB — never let a failure message
// (which rides a `::warning::` annotation) inline the whole comment body.
function redactArg(arg: string): string {
  return arg.startsWith('body=') ? `body=<${arg.length - 5} chars omitted>` : arg;
}

function runGh(args: string[]): string {
  const result = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const shown = args.map(redactArg).join(' ');
    throw new Error(`gh ${shown} exited ${result.status}: ${(result.stderr ?? '').trim()}`);
  }
  return result.stdout ?? '';
}

/** `gh api --paginate` runs `--jq` once PER PAGE (R-2) — a projecting filter
 *  like `.[].number` or `.[] | {id,body}` therefore already emits one JSON
 *  value per line across every page with no further slurping needed. */
function ghApiLines(path: string, jqFilter: string): unknown[] {
  const stdout = runGh(['api', path, '--paginate', '--jq', jqFilter]);
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as unknown);
}

function repoSlug(): string {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is not set — cannot address the GitHub API');
  return repo;
}

/** The real `gh api`-backed `GitHubCommentsApi` — the one seam this CLI
 *  injects into `rediffOpenPullRequests`; tests inject a fake instead. */
function createGhCommentsApi(repo: string): GitHubCommentsApi {
  return {
    async listOpenPullRequests(): Promise<OpenPullRequest[]> {
      const rows = ghApiLines(`repos/${repo}/pulls?state=open&per_page=100`, '.[].number');
      return rows.map((n) => ({ number: n as number }));
    },
    async listComments(prNumber: number): Promise<RawComment[]> {
      const rows = ghApiLines(`repos/${repo}/issues/${prNumber}/comments?per_page=100`, '.[] | {id,body}');
      return rows as RawComment[];
    },
    async updateComment(commentId: number, body: string): Promise<void> {
      // -f, never -F: `body` is an in-memory string, not a file path (R-2).
      runGh(['api', '--method', 'PATCH', `repos/${repo}/issues/comments/${commentId}`, '-f', `body=${body}`]);
    },
  };
}

async function main(): Promise<void> {
  let args: RediffCliArgs;
  try {
    args = parseRediffArgs(process.argv.slice(2));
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

  if (args.sha === null) {
    console.error('--sha <sha> is required');
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }
  const sha = args.sha;

  let baseline: BaselineRecord;
  try {
    baseline = readBaseline(sha);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  let repo: string;
  try {
    repo = repoSlug();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  const api = createGhCommentsApi(repo);

  let outcomes;
  try {
    outcomes = await rediffOpenPullRequests(api, baseline);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  const summary = summarizeOutcomes(outcomes);
  console.error(formatSummaryLine(summary));

  // One or two failures out of ten is flakiness; every attempted pull
  // request failing is a broken token/permission — see summarizeOutcomes.
  if (summary.systemicFailure) process.exitCode = 1;
}

await main();
