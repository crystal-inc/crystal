/**
 * The `gh`, `git` and filesystem half of `src/ci/forkReport.ts`. The fork's artifact stays one
 * zip in a temporary folder: its files are read out one by one, by our names and up to a size,
 * and never unpacked, so nothing in it can choose a path.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { baselinePath } from '../src/ci/baselineStore';
import {
  reportForkRun,
  type FinishedRun,
  type ForkReportSources,
  type OpenPullRequest,
  type ReadArtifactFile,
} from '../src/ci/forkReport';
import {
  MAX_RESULT_BYTES,
  UntrustedResultsError,
} from '../src/ci/untrustedResults';
import { ghApiLines, repoSlug, runGh, runGhBytes } from '../src/cli/gh';
import {
  parseReportForkRunArgs,
  USAGE,
  type ReportForkRunArgs,
} from '../src/cli/reportForkRunArgs';

const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;
const BASELINES_REF = 'origin/perf-baselines';
/** As far back as perf-pr.yml looks for a recorded baseline. */
const HISTORY_COMMITS = 500;

function git(args: string[]): string {
  const result = spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `git ${args[0]} exited ${result.status}: ${result.stderr.trim()}`,
    );
  return result.stdout;
}

const lines = (text: string): string[] =>
  text.split('\n').filter((line) => line.length > 0);

function zipReader(path: string): ReadArtifactFile {
  return (name) => {
    const result = spawnSync('unzip', ['-p', path, name], {
      maxBuffer: MAX_RESULT_BYTES,
      timeout: 30_000,
    });
    if (result.error)
      throw new UntrustedResultsError(`${name} is too big or cannot be read`);
    // 11: no such file in the archive.
    if (result.status === 11) return null;
    if (result.status !== 0)
      throw new UntrustedResultsError(`${name} cannot be read`);
    return result.stdout.toString('utf8');
  };
}

function createSources(
  repo: string,
  runId: string,
  workDir: string,
): ForkReportSources {
  const api = `repos/${repo}/actions/runs/${runId}`;
  let recorded: Set<string> | null = null;
  return {
    run: () =>
      JSON.parse(
        runGh([
          'api',
          api,
          '--jq',
          '{event, path, headSha: .head_sha, headBranch: .head_branch, headRepository: (.head_repository | if . then {id, owner: .owner.login} else null end)}',
        ]),
      ) as FinishedRun,
    openPullRequestsFrom: (owner, branch) =>
      ghApiLines(
        `repos/${repo}/pulls?state=open&per_page=100&head=${encodeURIComponent(`${owner}:${branch}`)}`,
        '.[] | {number, headSha: .head.sha, headRepositoryId: .head.repo.id, baseRef: .base.ref}',
      ) as OpenPullRequest[],
    artifact: (name) => {
      // A run started again keeps the artifacts of its earlier attempts.
      const newest = (
        ghApiLines(
          `${api}/artifacts?per_page=100&name=${encodeURIComponent(name)}`,
          '.artifacts[] | select(.expired | not) | {id, size: .size_in_bytes}',
        ) as { id: number; size: number }[]
      ).sort((a, b) => b.id - a.id)[0];
      if (!newest) return null;
      if (newest.size > MAX_ARTIFACT_BYTES)
        return () => {
          throw new UntrustedResultsError('the artifact is too big');
        };
      const path = join(workDir, `${newest.id}.zip`);
      writeFileSync(
        path,
        runGhBytes(['api', `repos/${repo}/actions/artifacts/${newest.id}/zip`]),
      );
      return zipReader(path);
    },
    history: (branch) =>
      lines(
        git([
          'rev-list',
          `--max-count=${HISTORY_COMMITS}`,
          `refs/remotes/origin/${branch}`,
        ]),
      ),
    hasBaseline: (sha) => {
      recorded ??= new Set(
        lines(
          git([
            'ls-tree',
            '-r',
            '--name-only',
            '--full-tree',
            BASELINES_REF,
            'baselines/',
          ]),
        ),
      );
      return recorded.has(baselinePath(sha));
    },
    baseline: (sha) => git(['show', `${BASELINES_REF}:${baselinePath(sha)}`]),
  };
}

function main(): void {
  let args: ReportForkRunArgs;
  try {
    args = parseReportForkRunArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (args.run === null || args.out === null) {
    console.error('--run and --out are required');
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'perf-fork-run-'));
  try {
    const report = reportForkRun(createSources(repoSlug(), args.run, workDir));
    if (report.kind === 'skipped') {
      console.error(`[report] nothing to post: ${report.reason}`);
      return;
    }
    mkdirSync(args.out, { recursive: true });
    for (const { file, markdown } of report.comments)
      writeFileSync(join(args.out, file), markdown, 'utf8');
    console.log(
      `pull_request=${report.pullRequest}\nhead_sha=${report.headSha}`,
    );
  } catch (err) {
    console.error(
      `::error title=perf comment not rendered::${err instanceof Error ? err.message : String(err)}`,
    );
    process.exitCode = 1;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main();
