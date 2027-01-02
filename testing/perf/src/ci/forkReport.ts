/**
 * Turns a finished `perf` run of a fork into the comments its pull request gets. It runs from
 * the default branch, never with the fork's code: what the fork produced is only read through
 * `untrustedResults.ts`, and WHICH pull request it belongs to comes from GitHub's own record of
 * the run. GitHub, the artifact and the recorded baselines are injected, so every branch is
 * testable without network.
 */
import { COMMENT_MARKER, renderComment, type CommentBaseline } from './comment';
import { compare } from './compare';
import {
  findNearestBaseline,
  parseBaseline,
  type BaselineRecord,
} from './baselineStore';
import { renderTimingComment, TIMING_MARKER } from './timingComment';
import {
  readMeasuredBase,
  readUntrustedResults,
  readUntrustedTiming,
  UntrustedResultsError,
} from './untrustedResults';

export const PERF_WORKFLOW_PATH = '.github/workflows/perf-pr.yml';
const COUNTERS_ARTIFACT = 'perf-results';
const TIMING_ARTIFACT = 'perf-timing-results';

/** GitHub's own record of the finished run. */
export interface FinishedRun {
  event: string;
  path: string;
  headSha: string;
  headBranch: string;
  /** `null` once the fork was deleted. */
  headRepository: { id: number; owner: string } | null;
}

export interface OpenPullRequest {
  number: number;
  headSha: string;
  headRepositoryId: number | null;
  baseRef: string;
}

/** One file of an artifact, or `null` when the artifact has no such file. Throws
 *  `UntrustedResultsError` for one that is too big to be a result. */
export type ReadArtifactFile = (name: string) => string | null;

export interface ForkReportSources {
  run(): FinishedRun;
  openPullRequestsFrom(owner: string, branch: string): OpenPullRequest[];
  /** `null` when the run uploaded no artifact of this name. */
  artifact(name: string): ReadArtifactFile | null;
  /** The newest commits of a branch of this repository, newest first. */
  history(branch: string): string[];
  hasBaseline(sha: string): boolean;
  baseline(sha: string): string;
}

export type ForkReport =
  | { kind: 'skipped'; reason: string }
  | {
      kind: 'report';
      pullRequest: number;
      headSha: string;
      comments: { file: 'counters.md' | 'timing.md'; markdown: string }[];
    };

const UNREADABLE =
  '_The results of this run could not be read, so there is nothing to compare. This also happens when a pull request adds a metric, a script or a scene that `main` does not know yet._\n';

/**
 * The open pull request a run measured. `null`: none is open at that commit any more, so the
 * run is stale. GitHub leaves the run's own list of pull requests empty for a fork.
 */
export function findMeasuredPullRequest(
  run: FinishedRun,
  candidates: readonly OpenPullRequest[],
): OpenPullRequest | null {
  const matches = candidates.filter(
    (pr) =>
      pr.headSha === run.headSha &&
      pr.headRepositoryId === run.headRepository?.id,
  );
  if (matches.length > 1)
    throw new Error(
      `pull requests ${matches.map((pr) => `#${pr.number}`).join(', ')} share this head, so the run cannot be told apart`,
    );
  return matches[0] ?? null;
}

function resolveBaseline(
  sources: ForkReportSources,
  history: readonly string[],
  measuredBase: string,
): { baseline: CommentBaseline; record: BaselineRecord | null } {
  const ancestors = history.slice(history.indexOf(measuredBase));
  const found = findNearestBaseline(ancestors, (sha) =>
    sources.hasBaseline(sha),
  );
  if (found === null) return { baseline: { kind: 'none' }, record: null };
  try {
    const record = parseBaseline(sources.baseline(found.sha));
    return { baseline: { kind: 'merge-base', ...found }, record };
  } catch {
    // Written by another harness version: no usable basis, as in cli/compare.ts.
    return { baseline: { kind: 'none' }, record: null };
  }
}

function countersComment(
  sources: ForkReportSources,
  read: ReadArtifactFile,
  baseRef: string,
): string {
  const results = readUntrustedResults(required(read, 'head.json'));
  const history = sources.history(baseRef);
  const measuredBase = readMeasuredBase(
    required(read, 'measured-base.txt'),
    history,
  );
  if (measuredBase === null)
    throw new UntrustedResultsError(
      'the measured base is not a recent commit of the base branch',
    );
  const { baseline, record } = resolveBaseline(sources, history, measuredBase);
  return renderComment({
    comparison: compare(record?.results ?? [], results),
    baseline,
    timing: null,
    headResults: results,
  });
}

function timingComment(read: ReadArtifactFile): string {
  const side = (name: string) => ({
    timing: readUntrustedTiming(required(read, `perf-timing-${name}.json`))
      .timing,
    releaseTiming: readUntrustedTiming(
      required(read, `perf-release-${name}.json`),
    ).releaseTiming,
  });
  return renderTimingComment(side('base'), side('head'));
}

function required(read: ReadArtifactFile, name: string): string {
  const text = read(name);
  if (text === null)
    throw new UntrustedResultsError(`the artifact has no ${name}`);
  return text;
}

/** Fixed text instead of the numbers, so that an older comment never passes for this run's. */
function orUnreadable(
  render: () => string,
  marker: string,
  heading: string,
  log: (message: string) => void,
): string {
  try {
    return render();
  } catch (err) {
    if (!(err instanceof UntrustedResultsError)) throw err;
    log(`::warning title=perf results not readable::${err.message}`);
    return `${marker}\n\n${heading}\n\n${UNREADABLE}`;
  }
}

export function reportForkRun(
  sources: ForkReportSources,
  log: (message: string) => void = console.error,
): ForkReport {
  const run = sources.run();
  if (run.event !== 'pull_request' || run.path !== PERF_WORKFLOW_PATH)
    return { kind: 'skipped', reason: 'not a perf run of a pull request' };
  if (run.headRepository === null)
    return { kind: 'skipped', reason: 'the fork no longer exists' };

  const pr = findMeasuredPullRequest(
    run,
    sources.openPullRequestsFrom(run.headRepository.owner, run.headBranch),
  );
  if (pr === null)
    return {
      kind: 'skipped',
      reason: 'no open pull request has this commit as its head any more',
    };

  const comments: Extract<ForkReport, { kind: 'report' }>['comments'] = [];
  const counters = sources.artifact(COUNTERS_ARTIFACT);
  if (counters !== null)
    comments.push({
      file: 'counters.md',
      markdown: orUnreadable(
        () => countersComment(sources, counters, pr.baseRef),
        COMMENT_MARKER,
        '## Performance',
        log,
      ),
    });
  const timing = sources.artifact(TIMING_ARTIFACT);
  if (timing !== null)
    comments.push({
      file: 'timing.md',
      markdown: orUnreadable(
        () => timingComment(timing),
        TIMING_MARKER,
        '## Paired A/B timing (base vs head, this runner only)',
        log,
      ),
    });
  if (comments.length === 0)
    return { kind: 'skipped', reason: 'the run measured nothing' };
  return {
    kind: 'report',
    pullRequest: pr.number,
    headSha: run.headSha,
    comments,
  };
}
