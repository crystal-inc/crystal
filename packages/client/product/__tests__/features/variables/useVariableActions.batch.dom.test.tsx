import { type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { parseVariableId } from '@repo/engine/variables';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useVariableActions } from '@/features/editor/core/variables';
import { addTestSet } from '../../_variableTestUtils';

async function setup(seed: (doc: WorkspaceDoc) => void) {
  const doc = await WorkspaceTesting.open({ workspaceId: `batch-${crypto.randomUUID()}` });
  seed(doc);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useVariableActions simultaneous batches', () => {
  it('bulk swap rewrites variable and node consumers from one old-to-new snapshot', async () => {
    const { doc, wrapper } = await setup((workspace) => {
      addTestSet(workspace.variableStore, {
        id: 'set',
        name: 'Set',
        variables: {
          a: { name: 'a', type: 'number', value: { type: 'number', source: '1' } },
          b: { name: 'b', type: 'number', value: { type: 'number', source: '2' } },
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
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
          valueSources: {
            sources: {
              width: { source: '{a}' },
              height: { source: '$b' },
            },
          },
        },
      });
    });
    const { result } = renderHook(() => useVariableActions(), { wrapper });

    const pairs = [
      { oldPath: 'a', newPath: 'b' },
      { oldPath: 'b', newPath: 'a' },
    ];
    let renamed: Awaited<ReturnType<typeof result.current.bulkRenameVariables>> | undefined;
    await act(async () => {
      renamed = await result.current.bulkRenameVariables('set', pairs);
      expect(renamed.ok).toBe(true);
    });
    expect(Object.isFrozen(renamed)).toBe(true);
    if (renamed?.ok) {
      // Bind the narrowed report to a const: the `let` above loses its
      // narrowing inside the arrow function below.
      const report = renamed;
      expect(Object.isFrozen(report.variablesUpdated)).toBe(true);
      expect(Object.isFrozen(report.nodesUpdated)).toBe(true);
      expect(() => report.nodesUpdated.push('changed')).toThrow();
    }
    expect(Object.isFrozen(pairs)).toBe(false);
    expect(Object.isFrozen(pairs[0])).toBe(false);

    const consumerLookup = doc.variableStore.getVariableAtPath('set', 'consumer');
    if (consumerLookup.kind !== 'Found') throw new Error('missing consumer');
    expect(
      (doc.variableStore.getVariable(consumerLookup.variableId)!.value as { source: string })
        .source,
    ).toBe('{b} + {a}');
    const sources = doc.getPages()[0]!.sceneGraph.getNode('node')!.components.valueSources!.sources;
    expect(sources.width?.source).toBe('{b}');
    expect(sources.height?.source).toBe('$a');
  });

  it('freezes bulk-rename failures and group-rename reports', async () => {
    const { doc, wrapper } = await setup((workspace) => {
      addTestSet(workspace.variableStore, {
        id: 'set',
        name: 'Set',
        variables: {
          'group.a': {
            name: 'group.a',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
        },
      });
    });
    const { result } = renderHook(() => useVariableActions(), { wrapper });
    let missing: Awaited<ReturnType<typeof result.current.bulkRenameVariables>> | undefined;
    let group: Awaited<ReturnType<typeof result.current.renameVariableGroup>> | undefined;
    await act(async () => {
      missing = await result.current.bulkRenameVariables('set', [
        { oldPath: 'missing', newPath: 'next' },
      ]);
      group = await result.current.renameVariableGroup('set', 'group', 'renamed');
    });
    expect(missing).toMatchObject({ ok: false, reason: 'Missing' });
    expect(Object.isFrozen(missing)).toBe(true);
    expect(Object.isFrozen(group)).toBe(true);
    expect(Object.isFrozen(group?.variablesUpdated)).toBe(true);
    expect(Object.isFrozen(group?.nodesUpdated)).toBe(true);
    await doc.destroy();
  });

  it('group delete preflights every identity before deleting the first variable', async () => {
    const duplicateId = parseVariableId('var-group-b');
    const { doc, wrapper } = await setup((workspace) => {
      addTestSet(workspace.variableStore, {
        id: 'set',
        name: 'Set',
        variables: {
          'group.a': {
            id: parseVariableId('var-group-a'),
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
      addTestSet(workspace.variableStore, { id: 'other', name: 'Other', variables: {} });
      const other = workspace.ydoc.getMap<Y.Map<unknown>>('sets').get('other')!;
      const variables = other.get('variables') as Y.Map<Y.Map<unknown>>;
      const duplicate = new Y.Map<unknown>();
      duplicate.set('path', 'remote.b');
      duplicate.set('type', 'number');
      duplicate.set('value', { type: 'number', source: '2' });
      variables.set(duplicateId, duplicate);
    });
    const { result } = renderHook(() => useVariableActions(), { wrapper });
    const before = [...Y.encodeStateAsUpdate(doc.ydoc)];

    await expect(
      act(async () => result.current.deleteVariableGroup('set', 'group')),
    ).rejects.toThrow();

    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual(before);
    expect(doc.variableStore.getVariableAtPath('set', 'group.a').kind).toBe('Found');
    expect(doc.variableStore.getVariableAtPath('set', 'group.b').kind).toBe('Found');
  });
});
