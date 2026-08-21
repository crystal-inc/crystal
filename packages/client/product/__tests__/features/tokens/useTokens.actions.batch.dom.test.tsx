import { type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useTokenActions } from '@/features/editor/core/tokens';
import { addTestSet } from '../../_tokenTestUtils';

async function setup(seed: (doc: WorkspaceDoc) => void) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `batch-${crypto.randomUUID()}`,
  });
  seed(doc);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useTokenActions simultaneous batches', () => {
  it('bulk swap rewrites token and node consumers from one old-to-new snapshot', async () => {
    const { doc, wrapper } = await setup((workspace) => {
      addTestSet(workspace.tokenStore, {
        id: 'set',
        name: 'Set',
        tokens: {
          a: {
            name: 'a',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
          b: {
            name: 'b',
            type: 'number',
            value: { type: 'number', source: '2' },
          },
          consumer: {
            name: 'consumer',
            type: 'number',
            value: { type: 'number', source: '{a} + {b}' },
          },
        },
      });
      const page = workspace.getPages()[0]!;
      page.sceneGraph.addNode({
        id: 'node',
        type: 'rect',
        name: 'Node',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          valueSources: {
            sources: {
              'transform:width': { source: '{a}' },
              'transform:height': { source: '$b' },
            },
          },
        },
      });
    });
    const { result } = renderHook(() => useTokenActions(), { wrapper });

    const pairs = [
      { oldPath: 'a', newPath: 'b' },
      { oldPath: 'b', newPath: 'a' },
    ];
    let renamed:
      | Awaited<ReturnType<typeof result.current.bulkRenameTokens>>
      | undefined;
    await act(async () => {
      renamed = await result.current.bulkRenameTokens('set', pairs);
      expect(renamed.ok).toBe(true);
    });
    expect(Object.isFrozen(renamed)).toBe(true);
    if (renamed?.ok) {
      // Bind the narrowed report to a const: the `let` above loses its
      // narrowing inside the arrow function below.
      const report = renamed;
      expect(Object.isFrozen(report.tokensUpdated)).toBe(true);
      expect(Object.isFrozen(report.nodesUpdated)).toBe(true);
      expect(() => report.nodesUpdated.push('changed')).toThrow();
    }
    expect(Object.isFrozen(pairs)).toBe(false);
    expect(Object.isFrozen(pairs[0])).toBe(false);

    const consumerLookup = doc.tokenStore.getTokenAtPath('set', 'consumer');
    if (consumerLookup.kind !== 'Found') throw new Error('missing consumer');
    expect(
      (
        doc.tokenStore.getToken(consumerLookup.tokenId)!.value as {
          source: string;
        }
      ).source,
    ).toBe('{b} + {a}');
    const sources = doc.getPages()[0]!.sceneGraph.getNode('node')!.components
      .valueSources!.sources;
    expect(sources['transform:width']?.source).toBe('{b}');
    expect(sources['transform:height']?.source).toBe('$a');
  });

  it('freezes bulk-rename failures and group-rename reports', async () => {
    const { doc, wrapper } = await setup((workspace) => {
      addTestSet(workspace.tokenStore, {
        id: 'set',
        name: 'Set',
        tokens: {
          'group.a': {
            name: 'group.a',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
        },
      });
    });
    const { result } = renderHook(() => useTokenActions(), { wrapper });
    let missing:
      | Awaited<ReturnType<typeof result.current.bulkRenameTokens>>
      | undefined;
    let group:
      | Awaited<ReturnType<typeof result.current.renameTokenGroup>>
      | undefined;
    await act(async () => {
      missing = await result.current.bulkRenameTokens('set', [
        { oldPath: 'missing', newPath: 'next' },
      ]);
      group = await result.current.renameTokenGroup('set', 'group', 'renamed');
    });
    expect(missing).toMatchObject({ ok: false, reason: 'Missing' });
    expect(Object.isFrozen(missing)).toBe(true);
    expect(Object.isFrozen(group)).toBe(true);
    expect(Object.isFrozen(group?.tokensUpdated)).toBe(true);
    expect(Object.isFrozen(group?.nodesUpdated)).toBe(true);
    await doc.destroy();
  });

  it('group delete preflights every identity before deleting the first token', async () => {
    const duplicateId = parseTokenId('var-group-b');
    const { doc, wrapper } = await setup((workspace) => {
      addTestSet(workspace.tokenStore, {
        id: 'set',
        name: 'Set',
        tokens: {
          'group.a': {
            id: parseTokenId('var-group-a'),
            name: 'group.a',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
          'group.b': {
            id: duplicateId,
            name: 'group.b',
            type: 'number',
            value: { type: 'number', source: '2' },
          },
        },
      });
      addTestSet(workspace.tokenStore, {
        id: 'other',
        name: 'Other',
        tokens: {},
      });
      const other = workspace.ydoc
        .getMap<Y.Map<unknown>>('tokenSets')
        .get('other')!;
      const tokens = other.get('tokens') as Y.Map<Y.Map<unknown>>;
      const duplicate = new Y.Map<unknown>();
      duplicate.set('path', 'remote.b');
      duplicate.set('type', 'number');
      duplicate.set('value', { type: 'number', source: '2' });
      tokens.set(duplicateId, duplicate);
    });
    const { result } = renderHook(() => useTokenActions(), { wrapper });
    const before = [...Y.encodeStateAsUpdate(doc.ydoc)];

    await expect(
      act(async () => result.current.deleteTokenGroup('set', 'group')),
    ).rejects.toThrow();

    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual(before);
    expect(doc.tokenStore.getTokenAtPath('set', 'group.a').kind).toBe('Found');
    expect(doc.tokenStore.getTokenAtPath('set', 'group.b').kind).toBe('Found');
  });
});
