import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  getInternalClipboardSnapshot,
  publishInternalClipboard,
  setInternalClipboard,
} from '../../src/shortcuts/actions';

afterEach(() => setInternalClipboard([]));

describe('publishInternalClipboard', () => {
  it('publishes externally built subtrees with their transfer', () => {
    const node = createTestNode('rect');
    publishInternalClipboard(
      [
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: node.id,
          nodes: [node],
        },
      ],
      'T',
    );
    expect(getInternalClipboardSnapshot()).toEqual({
      items: [expect.objectContaining({ rootId: node.id })],
      transfer: 'T',
    });
  });

  it('rejects a subtree whose root is not its first node and keeps the prior clipboard', () => {
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    publishInternalClipboard([
      { kind: 'subtree', destinationParentId: null, rootId: a.id, nodes: [a] },
    ]);
    const prior = getInternalClipboardSnapshot();
    expect(() =>
      publishInternalClipboard([
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: b.id,
          nodes: [a, b],
        },
      ]),
    ).toThrow();
    expect(getInternalClipboardSnapshot()).toBe(prior);
  });
});
