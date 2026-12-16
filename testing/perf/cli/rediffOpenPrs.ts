/**
 * Re-renders every OPEN pull request's sticky perf comment against a freshly recorded
 * baseline: the free re-diff `perf-baseline.yml` runs right after `recordBaseline.ts`. Plain
 * node process, no jsdom: everything deciding WHAT changes lives in `../src/ci/rediff.ts`;
 * this file is argv parsing, the baseline file read, the real `gh api`-backed
 * `GitHubCommentsApi`, and exit-code bookkeeping.
 *
 * `--sha`, not `git rev-parse HEAD`: the caller (the workflow) already knows `github.sha`, so
 * this stays a pure function of its arguments. GitHub calls are shelled through `gh api`
 * rather than a second HTTP client, reusing `perf-pr.yml`'s authenticated-request idiom.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { CliArgsError } from '../src/cli/args';
import {
  parseRediffArgs,
  USAGE,
  type RediffCliArgs,
} from '../src/cli/rediffArgs';
import {
  baselinePath,
  parseBaseline,
  type BaselineRecord,
} from '../src/ci/baselineStore';
import type {
  GitHubCommentsApi,
  OpenPullRequest,
  RawComment,
} from '../src/ci/rediff';
import {
  formatSummaryLine,
  rediffOpenPullRequests,
  summarizeOutcomes,
} from '../src/ci/rediff';

function readBaseline(sha: string): BaselineRecord {
  const path = baselinePath(sha);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new Error(
      `could not read ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return parseBaseline(text);
}

/** `-f body=<markdown>` can be tens of KB, never let a failure message
 *  (which rides a `::warning::` annotation) inline the whole comment body. */
function redactArg(arg: string): string {
  return arg.startsWith('body=')
    ? `body=<${arg.length - 5} chars omitted>`
    : arg;
}

/** `spawnSync` (not `execFileSync`) so a failing `gh` call's stderr is
 *  captured for the thrown error rather than only its exit code. */
function runGh(args: string[]): string {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const shown = args.map(redactArg).join(' ');
    throw new Error(
      `gh ${shown} exited ${result.status}: ${(result.stderr ?? '').trim()}`,
    );
  }
  return result.stdout ?? '';
}

/** `gh api --paginate` runs `--jq` once PER PAGE (R-2): a projecting filter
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
  if (!repo)
    throw new Error(
      'GITHUB_REPOSITORY is not set: cannot address the GitHub API',
    );
  return repo;
}

/** The real `gh api`-backed `GitHubCommentsApi`: the one seam this CLI
 *  injects into `rediffOpenPullRequests`; tests inject a fake instead. */
function createGhCommentsApi(repo: string): GitHubCommentsApi {
  return {
    async listOpenPullRequests(): Promise<OpenPullRequest[]> {
      const rows = ghApiLines(
        `repos/${repo}/pulls?state=open&per_page=100`,
        '.[].number',
      );
      return rows.map((n) => ({ number: n as number }));
    },
    async listComments(prNumber: number): Promise<RawComment[]> {
      // Only the workflow's own comments: anyone can comment on a public pull
      // request, and a copied marker must not be read or overwritten.
      const rows = ghApiLines(
        `repos/${repo}/issues/${prNumber}/comments?per_page=100`,
        '.[] | select(.user.login == "github-actions[bot]") | {id,body}',
      );
      return rows as RawComment[];
    },
    async updateComment(commentId: number, body: string): Promise<void> {
      // -f, never -F: `body` is an in-memory string, not a file path (R-2).
      runGh([
        'api',
        '--method',
        'PATCH',
        `repos/${repo}/issues/comments/${commentId}`,
        '-f',
        `body=${body}`,
      ]);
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

  // Every attempted pull request failing reads as a broken token/permission.
  // With exactly one open pull request that is a single failed `gh` call, which
  // reddens `main`: the price of the rule, see summarizeOutcomes.
  if (summary.systemicFailure) process.exitCode = 1;
}

await main();
