// @vitest-environment node
/**
 * Exercises `rediffOpenPullRequests` (`src/ci/rediff.ts`) directly: `cli/rediffOpenPrs.ts` is
 * only a thin argv/`gh api` wrapper around it. GitHub calls are injected, no subprocess, no
 * network; fixture comment bodies stand in for a real pull request's sticky comment.
 */
import { describe, expect, it } from 'vitest';

import { COMMENT_MARKER, renderComment } from '../../src/ci/comment';
import { compare } from '../../src/ci/compare';
import {
  findStickyComment,
  formatSummaryLine,
  rediffOpenPullRequests,
  summarizeOutcomes,
  type GitHubCommentsApi,
  type RawComment,
  type RediffOutcome,
} from '../../src/ci/rediff';
import type { MeasuredPerfResult } from '../../src/metrics/result';

const rec = (over: Partial<MeasuredPerfResult> = {}): MeasuredPerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'deltaBytes',
  label: 'data sent to the renderer',
  value: 100,
  unit: 'bytes',
  lowerIsBetter: true,
  unavailable: false,
  ...over,
});

const MAIN_SHA = 'newmain9';

/** A fake `GitHubCommentsApi`: one open pull request per entry, one
 *  comment thread each, and a spy on every `updateComment` call. */
function fakeApi(
  comments: Record<number, RawComment[]>,
): GitHubCommentsApi & { updates: { commentId: number; body: string }[] } {
  const updates: { commentId: number; body: string }[] = [];
  return {
    updates,
    async listOpenPullRequests() {
      return Object.keys(comments).map((n) => ({ number: Number(n) }));
    },
    async listComments(prNumber: number) {
      return comments[prNumber] ?? [];
    },
    async updateComment(commentId: number, body: string) {
      updates.push({ commentId, body });
    },
  };
}

describe('findStickyComment', () => {
  it('returns null when no comment carries the marker', () => {
    expect(
      findStickyComment([{ id: 1, body: 'unrelated comment' }]),
    ).toBeNull();
    expect(findStickyComment([])).toBeNull();
  });

  it('returns the first comment carrying the marker', () => {
    const target: RawComment = { id: 7, body: `${COMMENT_MARKER}\nsome body` };
    expect(findStickyComment([{ id: 1, body: 'other' }, target])).toBe(target);
  });
});

describe('rediffOpenPullRequests', () => {
  it('notes the new main on the comment and leaves its numbers as they were', async () => {
    const original = renderComment({
      comparison: compare([rec({ value: 100 })], [rec({ value: 130 })]),
      baseline: { kind: 'merge-base', sha: 'mergebase1', distance: 0 },
      timing: null,
      headResults: [rec({ value: 130 })],
    });

    const api = fakeApi({ 42: [{ id: 555, body: original }] });
    const outcomes = await rediffOpenPullRequests(api, MAIN_SHA, () => {});

    expect(outcomes).toEqual([{ prNumber: 42, status: 'updated' }]);
    expect(api.updates).toHaveLength(1);
    expect(api.updates[0]!.commentId).toBe(555);

    const md = api.updates[0]!.body;
    expect(md).toContain(`\`main\` has moved** to \`${MAIN_SHA}\``);
    // Everything that was there stays, the merge-base comparison included.
    expect(md.replace(/^> .*\n\n/m, '')).toBe(original);
    expect(md).toContain('100 → 130');
  });

  it('replaces the note when main moves again, rather than stacking another', async () => {
    const original = renderComment({
      comparison: { deltas: [], unchanged: 1, notMeasured: 0 },
      baseline: { kind: 'merge-base', sha: 'mergebase1', distance: 0 },
      timing: null,
      headResults: [rec()],
    });
    const api = fakeApi({ 1: [{ id: 1, body: original }] });
    await rediffOpenPullRequests(api, 'first', () => {});

    const again = fakeApi({ 1: [{ id: 1, body: api.updates[0]!.body }] });
    await rediffOpenPullRequests(again, 'second', () => {});
    const md = again.updates[0]!.body;

    expect(md).toContain('`second`');
    expect(md).not.toContain('`first`');
    expect(md.match(/has moved/g)).toHaveLength(1);
  });

  it('skips a pull request with no sticky comment at all', async () => {
    const messages: string[] = [];
    const api = fakeApi({ 2: [{ id: 1, body: 'totally unrelated comment' }] });

    const outcomes = await rediffOpenPullRequests(api, MAIN_SHA, (m) =>
      messages.push(m),
    );

    expect(outcomes).toEqual([
      {
        prNumber: 2,
        status: 'skipped',
        reason: expect.stringContaining('no sticky perf comment'),
      },
    ]);
    expect(api.updates).toHaveLength(0);
    expect(messages.some((m) => m.includes('#2'))).toBe(true);
  });

  it('handles multiple open pull requests independently', async () => {
    const goodBody = renderComment({
      comparison: { deltas: [], unchanged: 1, notMeasured: 0 },
      baseline: { kind: 'merge-base', sha: 'old-sha', distance: 0 },
      timing: null,
      headResults: [rec({ value: 100 })],
    });
    const api = fakeApi({
      10: [{ id: 100, body: goodBody }],
      11: [{ id: 101, body: 'no marker here' }],
    });

    const outcomes = await rediffOpenPullRequests(api, MAIN_SHA, () => {});

    expect(outcomes).toEqual([
      { prNumber: 10, status: 'updated' },
      { prNumber: 11, status: 'skipped', reason: expect.any(String) },
    ]);
    expect(api.updates).toHaveLength(1);
  });

  it('records a failure for one pull request without stopping the rest, logged as a ::warning::', async () => {
    const goodBody = renderComment({
      comparison: { deltas: [], unchanged: 1, notMeasured: 0 },
      baseline: { kind: 'merge-base', sha: 'old-sha', distance: 0 },
      timing: null,
      headResults: [rec({ value: 100 })],
    });

    const api: GitHubCommentsApi & {
      updates: { commentId: number; body: string }[];
    } = {
      updates: [],
      async listOpenPullRequests() {
        return [{ number: 1 }, { number: 2 }];
      },
      async listComments(prNumber: number) {
        if (prNumber === 1) throw new Error('rate limited');
        return [{ id: 2, body: goodBody }];
      },
      async updateComment(commentId: number, body: string) {
        this.updates.push({ commentId, body });
      },
    };

    const messages: string[] = [];
    const outcomes = await rediffOpenPullRequests(api, MAIN_SHA, (m) =>
      messages.push(m),
    );

    expect(outcomes).toEqual([
      { prNumber: 1, status: 'failed', reason: 'rate limited' },
      { prNumber: 2, status: 'updated' },
    ]);
    expect(api.updates).toHaveLength(1);
    expect(
      messages.some(
        (m) =>
          m.startsWith('::warning') &&
          m.includes('#1') &&
          m.includes('rate limited'),
      ),
    ).toBe(true);
  });

  it('propagates a failure to list pull requests as a thrown error, before any per-PR work', async () => {
    const api: GitHubCommentsApi = {
      listOpenPullRequests: async () => {
        throw new Error('gh not authenticated');
      },
      listComments: async () => [],
      updateComment: async () => {},
    };

    await expect(
      rediffOpenPullRequests(api, MAIN_SHA, () => {}),
    ).rejects.toThrow('gh not authenticated');
  });

  it('returns an empty outcome list when there are no open pull requests', async () => {
    const api = fakeApi({});
    const outcomes = await rediffOpenPullRequests(api, MAIN_SHA, () => {});
    expect(outcomes).toEqual([]);
  });
});

describe('summarizeOutcomes', () => {
  const updated = (n: number): RediffOutcome => ({
    prNumber: n,
    status: 'updated',
  });
  const skipped = (n: number): RediffOutcome => ({
    prNumber: n,
    status: 'skipped',
    reason: 'no embed',
  });
  const failed = (n: number): RediffOutcome => ({
    prNumber: n,
    status: 'failed',
    reason: 'boom',
  });

  it('is not systemic when every attempted pull request failed but none were attempted (all skipped)', () => {
    const summary = summarizeOutcomes([skipped(1), skipped(2), skipped(3)]);
    expect(summary).toEqual({
      updated: 0,
      skipped: 3,
      failed: 0,
      total: 3,
      systemicFailure: false,
    });
  });

  it('is not systemic for an empty outcome list', () => {
    expect(summarizeOutcomes([]).systemicFailure).toBe(false);
  });

  it('is not systemic for a partial failure, at least one update succeeded', () => {
    const summary = summarizeOutcomes([
      updated(1),
      updated(2),
      failed(3),
      skipped(4),
    ]);
    expect(summary).toEqual({
      updated: 2,
      skipped: 1,
      failed: 1,
      total: 4,
      systemicFailure: false,
    });
  });

  it('IS systemic when every attempted pull request failed and at least one was attempted', () => {
    const summary = summarizeOutcomes([
      failed(1),
      failed(2),
      failed(3),
      skipped(4),
    ]);
    expect(summary).toEqual({
      updated: 0,
      skipped: 1,
      failed: 3,
      total: 4,
      systemicFailure: true,
    });
  });

  it('IS systemic for a single failed attempt with no successes and no skips', () => {
    expect(summarizeOutcomes([failed(1)]).systemicFailure).toBe(true);
  });

  it('skips never count toward the failure tally, however many there are', () => {
    const allSkipped = Array.from({ length: 10 }, (_, i) => skipped(i));
    const summary = summarizeOutcomes(allSkipped);
    expect(summary.failed).toBe(0);
    expect(summary.systemicFailure).toBe(false);
  });
});

describe('formatSummaryLine', () => {
  it('reports the exact counts in the documented one-line format', () => {
    const summary = summarizeOutcomes([
      { prNumber: 1, status: 'updated' },
      { prNumber: 2, status: 'updated' },
      { prNumber: 3, status: 'skipped', reason: 'no embed' },
      { prNumber: 4, status: 'failed', reason: 'boom' },
    ]);
    expect(formatSummaryLine(summary)).toBe(
      '[rediff] summary: 2 updated, 1 skipped, 1 failed (of 4 open pull requests)',
    );
  });

  it('reports all-zero for an empty run', () => {
    expect(formatSummaryLine(summarizeOutcomes([]))).toBe(
      '[rediff] summary: 0 updated, 0 skipped, 0 failed (of 0 open pull requests)',
    );
  });
});
