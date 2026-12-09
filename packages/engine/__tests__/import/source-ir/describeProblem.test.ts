import { describe, it, expect } from 'vitest';
import {
  describeSourceIRProblem,
  type SourceIRProblem,
} from '@repo/engine/import';

describe('describeSourceIRProblem', () => {
  it('names the page and both counts for a resource limit', () => {
    expect(
      describeSourceIRProblem({
        kind: 'resource-limit',
        pageIndex: 3,
        resource: 'nodes',
        actual: 10_001,
        limit: 10_000,
      }),
    ).toBe('Page 4 has 10,001 layers; an import page can hold at most 10,000.');
  });

  it('describes every problem kind with its location', () => {
    const problems: SourceIRProblem[] = [
      {
        kind: 'malformed-source-ir',
        path: 'pages[0]',
        reason: 'not an object',
      },
      { kind: 'duplicate-node-id', pageIndex: 0, nodeId: 'a' },
      { kind: 'unknown-parent', pageIndex: 0, nodeId: 'a', parentId: 'p' },
      {
        kind: 'parents-out-of-order',
        pageIndex: 0,
        nodeId: 'a',
        parentId: 'p',
      },
      { kind: 'dangling-root', pageIndex: 0, nodeId: 'a' },
      { kind: 'root-not-root', pageIndex: 0, nodeId: 'a', parentId: 'p' },
      {
        kind: 'missing-asset',
        pageIndex: 0,
        nodeId: 'a',
        hash: 'h',
        via: 'fill',
      },
      { kind: 'illegal-parenting', pageIndex: 0, parentId: 'p', childId: 'a' },
      { kind: 'invalid-node', pageIndex: 0, nodeId: 'a', reason: 'bad width' },
    ];

    for (const problem of problems) {
      expect(describeSourceIRProblem(problem)).toMatch(
        /pages\[0\]|page 1|Page 1/,
      );
    }
  });
});
