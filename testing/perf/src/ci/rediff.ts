/**
 * The free re-diff: given a freshly recorded baseline, re-render every open
 * pull request's sticky comment against it WITHOUT running the benchmark
 * again — the head run's `PerfResult[]` already rides embedded in the
 * comment (`comment.ts`'s `renderComment`/`extractEmbeddedResults`).
 *
 * Plain node, no filesystem, no `gh` subprocess — the GitHub reads/writes
 * are the one injected seam (`GitHubCommentsApi`), so this module is
 * testable with fixture comment bodies and no network. `cli/rediffOpenPrs.ts`
 * supplies the real `gh api`-backed implementation.
 */
import type { BaselineRecord } from './baselineStore';
import { compare } from './compare';
import { COMMENT_MARKER, extractEmbeddedResults, renderComment } from './comment';

export interface OpenPullRequest {
  number: number;
}

export interface RawComment {
  id: number;
  body: string;
}

export interface GitHubCommentsApi {
  listOpenPullRequests(): Promise<OpenPullRequest[]>;
  listComments(prNumber: number): Promise<RawComment[]>;
  updateComment(commentId: number, body: string): Promise<void>;
}

export interface RediffOutcome {
  prNumber: number;
  status: 'updated' | 'skipped' | 'failed';
  /** Present for `'skipped'` and `'failed'` — absent for `'updated'`. */
  reason?: string;
}

/**
 * The first comment carrying `COMMENT_MARKER` — GitHub returns a pull
 * request's comments in creation order, so this is the original sticky
 * comment `perf-pr.yml` posted or last patched, even if a workflow race
 * ever left a duplicate behind.
 */
export function findStickyComment(comments: readonly RawComment[]): RawComment | null {
  return comments.find((c) => c.body.includes(COMMENT_MARKER)) ?? null;
}

/**
 * Re-diffs every open pull request's sticky comment against `baseline`.
 * A comment with no usable embed — missing entirely, a stale
 * `PERF_HARNESS_VERSION`, or structurally invalid — is a SKIP with a logged
 * reason (R-4): that pull request predates this feature, or its embed did,
 * and refreshes on its next push. A per-pull-request failure (a broken
 * `GitHubCommentsApi` call) does not stop the remaining pull requests; it is
 * recorded as `'failed'` and the caller decides how to report it.
 */
export async function rediffOpenPullRequests(
  api: GitHubCommentsApi,
  baseline: BaselineRecord,
  log: (message: string) => void = console.error,
): Promise<RediffOutcome[]> {
  const outcomes: RediffOutcome[] = [];

  let prs: OpenPullRequest[];
  try {
    prs = await api.listOpenPullRequests();
  } catch (err) {
    throw new Error(`could not list open pull requests: ${err instanceof Error ? err.message : String(err)}`);
  }

  for (const pr of prs) {
    try {
      const comments = await api.listComments(pr.number);
      const sticky = findStickyComment(comments);
      if (sticky === null) {
        const reason = 'no sticky perf comment on this pull request — it will get one on its next push';
        log(`[rediff] pull request #${pr.number}: skipped — ${reason}`);
        outcomes.push({ prNumber: pr.number, status: 'skipped', reason });
        continue;
      }

      const headResults = extractEmbeddedResults(sticky.body);
      if (headResults === null) {
        const reason =
          'comment has no usable embedded results (predates this feature, a stale harness version, or malformed) — it will refresh on its next push';
        log(`[rediff] pull request #${pr.number}: skipped — ${reason}`);
        outcomes.push({ prNumber: pr.number, status: 'skipped', reason });
        continue;
      }

      const comparison = compare(baseline.results, headResults);
      const markdown = renderComment({
        comparison,
        baselineSha: baseline.sha,
        baselineDistance: 0,
        gates: [],
        timing: null,
        headResults,
      });

      await api.updateComment(sticky.id, markdown);
      log(`[rediff] pull request #${pr.number}: updated against baseline ${baseline.sha}`);
      outcomes.push({ prNumber: pr.number, status: 'updated' });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`[rediff] pull request #${pr.number}: failed — ${reason}`);
      outcomes.push({ prNumber: pr.number, status: 'failed', reason });
    }
  }

  return outcomes;
}
