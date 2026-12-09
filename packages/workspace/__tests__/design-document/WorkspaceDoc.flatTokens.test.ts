import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { TokenId } from '@repo/engine/tokens';

import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { KNOWN_ROOTS, TOKENS } from '../../src/design-document/workspaceRoots';
import { inspectRawWorkspaceUpdateProtection } from '../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { WorkspaceTesting } from '../../src/testing';

/**
 * The flat tokens root is a workspace root like the other token roots: it
 * hydrates, passes raw-update protection, and moves under Undo. Documents with
 * tokens still nested in their Set (the layout before the flat root) open
 * unchanged.
 */

const NUMBER = { type: 'number', source: '1' } as const;

describe('WorkspaceDoc — flat tokens root', () => {
  it('registers the root so its updates pass raw-update protection', async () => {
    expect(KNOWN_ROOTS.has(TOKENS)).toBe(true);
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'flat-tokens-protection',
    });
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(workspace.ydoc));
      const baseline = Y.encodeStateVector(peer);
      const record = new Y.Map<unknown>();
      record.set('setId', 'set');
      record.set('path', 'space');
      record.set('type', 'number');
      record.set('value', NUMBER);
      peer.getMap<Y.Map<unknown>>(TOKENS).set('token', record);

      expect(
        inspectRawWorkspaceUpdateProtection(
          workspace,
          Y.encodeStateAsUpdate(peer, baseline),
        ),
      ).toEqual({ ok: true });
    } finally {
      peer.destroy();
      workspace.destroy();
    }
  });

  it('undoes a cross-set move as one step back into the original set', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'flat-tokens-undo',
    });
    try {
      const store = workspace.tokenStore;
      await workspace.atomic('Seed', () => {
        store.addSet({ id: 'a', name: 'A', tokens: {} });
        store.addSet({ id: 'b', name: 'B', tokens: {} });
        store.setToken('a', 'token' as TokenId, {
          path: 'space',
          name: 'space',
          type: 'number',
          value: NUMBER,
        });
      });
      await workspace.atomic('Move', () => {
        store.moveToken({
          tokenId: 'token' as TokenId,
          expectedSource: { setId: 'a', path: 'space' },
          destination: { setId: 'b', path: 'gap' },
        });
      });
      expect(store.getTokenLocation('token' as TokenId)).toMatchObject({
        location: { setId: 'b', path: 'gap' },
      });

      workspace.undo.undo();

      expect(store.getTokenLocation('token' as TokenId)).toMatchObject({
        kind: 'Found',
        location: { setId: 'a', path: 'space' },
      });
      expect(store.getSet('b')!.tokens.size).toBe(0);
    } finally {
      workspace.destroy();
    }
  });

  it('opens a document whose tokens are nested in their set, without writing', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'flat-tokens-legacy',
    });
    try {
      source.tokenStore.addSet({ id: 'set', name: 'Set', tokens: {} });
      const nested = source.ydoc
        .getMap<Y.Map<unknown>>('tokenSets')
        .get('set')!
        .get('tokens') as Y.Map<Y.Map<unknown>>;
      const record = new Y.Map<unknown>();
      record.set('path', 'space');
      record.set('type', 'number');
      record.set('value', NUMBER);
      source.ydoc.transact(() => nested.set('legacy', record));

      const snapshot = source.captureSnapshot();
      const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(snapshot);
      try {
        expect(
          reopened.tokenStore.getTokenLocation('legacy' as TokenId),
        ).toMatchObject({
          kind: 'Found',
          location: { setId: 'set', path: 'space' },
        });
        expect(reopened.getRevision()).toBe(snapshot.revision);
        expect(reopened.ydoc.getMap(TOKENS).size).toBe(0);
      } finally {
        reopened.destroy();
      }
    } finally {
      source.destroy();
    }
  });
});
