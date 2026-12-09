// @vitest-environment node
// Pins that ci/*.ts stays importable without the DOM: any of them dragging
// in `@repo/product` (via `../index` -> `metrics/collect` -> `bootEditor`)
// fails to even IMPORT under a plain node environment, before any assertion.
import { describe, expect, it } from 'vitest';
import { PERF_HARNESS_VERSION } from '../../src/version';

import { baselinePath } from '../../src/ci/baselineStore';
import { COMMENT_MARKER } from '../../src/ci/comment';
import { compare } from '../../src/ci/compare';
import { findStickyComment, rediffOpenPullRequests } from '../../src/ci/rediff';

describe('ci modules import cleanly under a node environment (no DOM)', () => {
  it('comment.ts', () => {
    expect(COMMENT_MARKER).toBe('<!-- perf-bot -->');
  });

  it('compare.ts', () => {
    expect(compare([], [])).toEqual({
      deltas: [],
      unchanged: 0,
      notMeasured: 0,
    });
  });

  it('baselineStore.ts', () => {
    expect(baselinePath('abc123')).toBe('baselines/abc123.json');
  });

  it('rediff.ts', async () => {
    expect(findStickyComment([])).toBeNull();
    const outcomes = await rediffOpenPullRequests(
      {
        listOpenPullRequests: async () => [],
        listComments: async () => [],
        updateComment: async () => {},
      },
      { sha: 'abc123', harnessVersion: PERF_HARNESS_VERSION, results: [] },
      () => {},
    );
    expect(outcomes).toEqual([]);
  });
});
