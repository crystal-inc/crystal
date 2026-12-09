/**
 * The free re-diff: re-renders every open pull request's sticky comment against a freshly
 * recorded baseline WITHOUT running the benchmark again — the head run's `PerfResult[]` rides
 * embedded in the comment already. Plain node, no filesystem, no `gh` subprocess: GitHub
 * reads/writes are the one injected seam (`GitHubCommentsApi`), so this is testable with
 * fixture comment bodies and no network.
 */
import type { BaselineRecord } from './baselineStore';
import { compare } from './compare';
import {
  COMMENT_MARKER,
  extractEmbeddedResults,
  renderComment,
} from './comment';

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

// Discriminated on `status` so `reason` is compiler-enforced: required for
// `'skipped'`/`'failed'`, absent for `'updated'`.
export type RediffOutcome =
  | { prNumber: number; status: 'updated' }
  | { prNumber: number; status: 'skipped'; reason: string }
  | { prNumber: number; status: 'failed'; reason: string };

export interface RediffSummary {
  updated: number;
  skipped: number;
  failed: number;
  total: number;
  /** Every attempted pull request failed, and at least one was attempted; skips
   *  carry no signal either way. Ten out of ten is a broken token — but with a
   *  single open pull request it is one flaky call, and reddens `main` alike. */
  systemicFailure: boolean;
}

export function summarizeOutcomes(
  outcomes: readonly RediffOutcome[],
): RediffSummary {
  const updated = outcomes.filter((o) => o.status === 'updated').length;
  const skipped = outcomes.filter((o) => o.status === 'skipped').length;
  const failed = outcomes.filter((o) => o.status === 'failed').length;
  const attempted = updated + failed;
  return {
    updated,
    skipped,
    failed,
    total: outcomes.length,
    systemicFailure: attempted > 0 && updated === 0,
  };
}

export function formatSummaryLine(summary: RediffSummary): string {
  return `[rediff] summary: ${summary.updated} updated, ${summary.skipped} skipped, ${summary.failed} failed (of ${summary.total} open pull requests)`;
}

/** The first comment carrying `COMMENT_MARKER` — GitHub returns comments in creation order,
 *  so this is the original sticky comment even if a workflow race left a duplicate behind. */
export function findStickyComment(
  comments: readonly RawComment[],
): RawComment | null {
  return comments.find((c) => c.body.includes(COMMENT_MARKER)) ?? null;
}

/**
 * Re-diffs every open pull request's sticky comment against `baseline`. A missing/stale/
 * invalid embed is a SKIP, not a failure. A per-pull-request error is a `::warning::`-annotated
 * `'failed'` outcome and the loop continues.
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
    throw new Error(
      `could not list open pull requests: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  for (const pr of prs) {
    try {
      const comments = await api.listComments(pr.number);
      const sticky = findStickyComment(comments);
      if (sticky === null) {
        const reason =
          'no sticky perf comment on this pull request — it will get one on its next push';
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
      // `main-tip`, never `merge-base`: this baseline is a DESCENDANT of the
      // pull request's merge base, so the delta is no longer its effect alone.
      const markdown = renderComment({
        comparison,
        baseline: { kind: 'main-tip', sha: baseline.sha },
        timing: null,
        headResults,
      });

      await api.updateComment(sticky.id, markdown);
      log(
        `[rediff] pull request #${pr.number}: updated against baseline ${baseline.sha}`,
      );
      outcomes.push({ prNumber: pr.number, status: 'updated' });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(
        `::warning title=perf rediff failed for pull request #${pr.number}::${reason}`,
      );
      outcomes.push({ prNumber: pr.number, status: 'failed', reason });
    }
  }

  return outcomes;
}
