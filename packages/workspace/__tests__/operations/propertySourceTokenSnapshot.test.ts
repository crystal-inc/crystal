import { describe, expect, it } from 'vitest';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { toPropertySourceTokenSnapshot } from '../../src/operations/values/effectiveTokenSnapshot';

/**
 * Every consumer of one resolution snapshot reads the same Property-source
 * view of it. Deriving the view per call copied the whole Token context once
 * per consumer, which made an undo's diagnostics reconcile and each propagation
 * walk O(consumers × Tokens).
 */
describe('toPropertySourceTokenSnapshot', () => {
  it('derives one view per resolution snapshot and a fresh one when Tokens change', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'property-source-token-snapshot-view',
    });
    try {
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('gap');
      const setGap = (source: string) =>
        doc.tokenStore.setToken('tokens', tokenId, {
          id: tokenId,
          setId: 'tokens',
          path: 'space.gap',
          name: 'space.gap',
          type: 'spacing',
          value: { type: 'spacing', source },
        });
      setGap('8');

      const first = doc.tokenStore.getResolutionSnapshot();
      // The cache hands the same frozen snapshot to every consumer…
      expect(doc.tokenStore.getResolutionSnapshot()).toBe(first);
      // …so they all share one derived view rather than one copy each.
      const view = toPropertySourceTokenSnapshot(first);
      expect(toPropertySourceTokenSnapshot(first)).toBe(view);
      expect(view.values.get('space.gap')).toMatchObject({ source: '8' });

      setGap('16');
      const next = doc.tokenStore.getResolutionSnapshot();
      expect(next).not.toBe(first);
      expect(
        toPropertySourceTokenSnapshot(next).values.get('space.gap'),
      ).toMatchObject({ source: '16' });
      // The earlier view still describes the snapshot it was derived from.
      expect(view.values.get('space.gap')).toMatchObject({ source: '8' });
    } finally {
      doc.destroy();
    }
  });
});
