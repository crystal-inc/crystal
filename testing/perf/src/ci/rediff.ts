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
  /** Every non-skipped pull request failed and at least one was attempted —
   *  ten-out-of-ten, not one flaky call. Skips carry no signal either way. */
  systemicFailure: boolean;
}

export function summarizeOutcomes(outcomes: readonly RediffOutcome[]): RediffSummary {
  const updated = outcomes.filter((o) => o.status === 'updated').length;
  const skipped = outcomes.filter((o) => o.status === 'skipped').length;
  const failed = outcomes.filter((o) => o.status === 'failed').length;
  const attempted = updated + failed;
  return { updated, skipped, failed, total: outcomes.length, systemicFailure: attempted > 0 && updated === 0 };
}

export function formatSummaryLine(summary: RediffSummary): string {
  return `[rediff] summary: ${summary.updated} updated, ${summary.skipped} skipped, ${summary.failed} failed (of ${summary.total} open pull requests)`;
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
 * Re-diffs every open pull request's sticky comment against `baseline`. A
 * missing/stale/invalid embed is a SKIP (normal outcome, not a failure). A
 * per-pull-request error is a `::warning::`-annotated `'failed'` outcome and
 * the loop continues — `summarizeOutcomes` decides whether the whole run is
 * a systemic failure (see its own doc comment).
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
      log(`::warning title=perf rediff failed for pull request #${pr.number}::${reason}`);
      outcomes.push({ prNumber: pr.number, status: 'failed', reason });
    }
  }

  return outcomes;
}
