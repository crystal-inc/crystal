import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  renameVariableWithConsumers,
  WorkspaceActionRunner,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { asPureReference } from '@repo/engine/variables';
import type { Variable, VariableSet } from '@repo/engine/variables';
import { addTestSet, getTestVariable } from '../../_variableTestUtils';

function makeSet(id: string, variables: Record<string, Variable>): VariableSet {
  return { id, name: id, variables };
}

async function runAction<T>(
  doc: WorkspaceDoc,
  action: (mutation: WorkspaceMutationContext) => T,
): Promise<T> {
  const result = await new WorkspaceActionRunner(doc).run(
    'test action',
    action,
  );
  if (!result.ok) throw result.error.cause;
  return result.value;
}

describe('renameVariableWithConsumers', () => {
  it('rewrites expression references in other variables and bindings on nodes', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });

    // A set with `colors.primary` (literal color token) + `colors.background`
    // (reference token that references `{colors.primary}`).
    const primary: Variable = {
      name: 'colors.primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000' },
    };
    const background: Variable = {
      name: 'colors.background',
      type: 'color',
      value: { type: 'color', source: '{colors.primary}' },
    };
    await doc.atomic('seed variables', () => {
      addTestSet(
        doc.variableStore,
        makeSet('colors', {
          'colors.primary': primary,
          'colors.background': background,
        }),
      );
    });

    // A node on the default page with a variableBinding to colors.primary.
    const page = doc.getPages()[0]!;
    await doc.atomic('seed node', () => {
      page.sceneGraph.addNode({
        id: 'rect1',
        type: 'rect',
        name: 'R',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          fills: {
            fills: [
              {
                referenceId: 'fill-1',
                paint: {
                  type: 'solid',
                  color: { r: 1, g: 0, b: 0, a: 1 },
                },
                opacity: 1,
                visible: true,
              },
            ],
          },
          valueSources: {
            sources: {
              'fill:fill-1:paint': {
                source: '{colors.primary}',
              },
            },
          },
        },
      });
    });

    // Rename.
    const primaryId = doc.variableStore.getVariableAtPath(
      'colors',
      'colors.primary',
    );
    if (primaryId.kind !== 'Found')
      throw new Error('expected primary variable');
    await runAction(doc, (mutation) => {
      renameVariableWithConsumers(
        doc,
        mutation,
        primaryId.variableId,
        'colors.primary',
        'colors.brand.primary',
        {
          updateConsumers: true,
        },
      );
    });

    // Assert — background source is rewritten.
    const bgAfter = getTestVariable(doc.variableStore, 'colors', 'colors.background');
    expect(bgAfter).toBeDefined();
    expect((bgAfter!.value as { source: string }).source).toBe('{colors.brand.primary}');

    // Primary moved to the new path.
    expect(getTestVariable(doc.variableStore, 'colors', 'colors.primary')).toBeUndefined();
    expect(getTestVariable(doc.variableStore, 'colors', 'colors.brand.primary')).toBeDefined();

    // Node binding is rewritten.
    const nodeAfter = page.sceneGraph.getNode('rect1');
    const sourcesAfter = nodeAfter?.components.valueSources?.sources;
    expect(asPureReference(sourcesAfter?.['fill:fill-1:paint']?.source ?? '')).toBe(
      'colors.brand.primary',
    );

    doc.destroy();
  });

  it('updateConsumers=false leaves references pointing at old path', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const background: Variable = {
      name: 'colors.background',
      type: 'color',
      value: { type: 'color', source: '{colors.primary}' },
    };
    const primary: Variable = {
      name: 'colors.primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000' },
    };
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          'colors.primary': primary,
          'colors.background': background,
        }),
      );
    });
    const primaryId = doc.variableStore.getVariableAtPath(
      's',
      'colors.primary',
    );
    if (primaryId.kind !== 'Found')
      throw new Error('expected primary variable');
    await runAction(doc, (mutation) => {
      renameVariableWithConsumers(
        doc,
        mutation,
        primaryId.variableId,
        'colors.primary',
        'colors.brand',
        {
          updateConsumers: false,
        },
      );
    });
    const bg = getTestVariable(doc.variableStore, 's', 'colors.background');
    expect((bg!.value as { source: string }).source).toBe('{colors.primary}');
    doc.destroy();
  });

  it('renames a self-referencing variable and rewrites its own reference atomically', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'self-reference-rename',
    });
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          self: {
            name: 'self',
            type: 'number',
            value: { type: 'number', source: '{self} + 1' },
          },
        }),
      );
    });
    const self = doc.variableStore.getVariableAtPath('s', 'self');
    if (self.kind !== 'Found') throw new Error('expected self variable');

    const report = await runAction(doc, (mutation) =>
      renameVariableWithConsumers(
        doc,
        mutation,
        self.variableId,
        'self',
        'renamed',
        {
          updateConsumers: true,
        },
      ),
    );

    expect(report.conflict).toBe(false);
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.variablesUpdated)).toBe(true);
    expect(Object.isFrozen(report.nodesUpdated)).toBe(true);
    expect(getTestVariable(doc.variableStore, 's', 'self')).toBeUndefined();
    expect(getTestVariable(doc.variableStore, 's', 'renamed')?.value).toEqual({
      type: 'number',
      source: '{renamed} + 1',
    });
    await doc.destroy();
  });

  it('returns conflict=true without mutating when newPath exists', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const a: Variable = {
      name: 'a',
      type: 'number',
      value: { type: 'number', source: '1' },
    };
    const b: Variable = {
      name: 'b',
      type: 'number',
      value: { type: 'number', source: '2' },
    };
    await doc.atomic('seed', () => {
      addTestSet(doc.variableStore, makeSet('s', { a, b }));
    });
    const aId = doc.variableStore.getVariableAtPath('s', 'a');
    if (aId.kind !== 'Found') throw new Error('expected variable a');
    const report = await runAction(doc, (mutation) =>
      renameVariableWithConsumers(doc, mutation, aId.variableId, 'a', 'b', {
        updateConsumers: true,
      }),
    );
    expect(report.conflict).toBe(true);
    if (!report.conflict) throw new Error('expected a conflicting report');
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.failure)).toBe(true);
    if (report.failure.reason === 'VariableNameConflict') {
      expect(Object.isFrozen(report.failure.conflictingIds)).toBe(true);
    }
    // Both variables should still exist at their original paths.
    expect(getTestVariable(doc.variableStore, 's', 'a')).toBeDefined();
    expect(getTestVariable(doc.variableStore, 's', 'b')).toBeDefined();
    doc.destroy();
  });

  it('preflights every consumer and leaves all state unchanged when one is ambiguous', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'rename-consumer-conflict',
    });
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          primary: {
            name: 'primary',
            type: 'color',
            value: { type: 'color', source: '#fff' },
          },
          consumer: {
            name: 'consumer',
            type: 'color',
            value: { type: 'color', source: '{primary}' },
          },
        }),
      );
    });
    const primary = doc.variableStore.getVariableAtPath('s', 'primary');
    const consumer = doc.variableStore.getVariableAtPath('s', 'consumer');
    if (primary.kind !== 'Found' || consumer.kind !== 'Found')
      throw new Error('expected variables');

    const duplicateSet = new Y.Map<unknown>();
    duplicateSet.set('sys:id', 'duplicate');
    duplicateSet.set('sys:name', 'Duplicate');
    duplicateSet.set('sys:index', 'z');
    duplicateSet.set('sys:version', 1);
    const duplicateVariables = new Y.Map<Y.Map<unknown>>();
    const duplicateConsumer = new Y.Map<unknown>();
    duplicateConsumer.set('path', 'duplicate.consumer');
    duplicateConsumer.set('type', 'color');
    duplicateConsumer.set('value', { type: 'color', source: '{primary}' });
    duplicateVariables.set(consumer.variableId, duplicateConsumer);
    duplicateSet.set('variables', duplicateVariables);
    doc.ydoc.getMap<Y.Map<unknown>>('sets').set('duplicate', duplicateSet);

    const before = Y.encodeStateAsUpdate(doc.ydoc);
    const report = await runAction(doc, (mutation) =>
      renameVariableWithConsumers(
        doc,
        mutation,
        primary.variableId,
        'primary',
        'renamed',
        {
          updateConsumers: true,
        },
      ),
    );

    expect(report.conflict).toBe(true);
    expect(report.variablesUpdated).toEqual([]);
    expect(report.nodesUpdated).toEqual([]);
    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...before]);
    expect(doc.variableStore.getVariableAtPath('s', 'primary').kind).toBe('Found');
    await doc.destroy();
  });

  it('rejects consumer propagation from an ambiguous old path while bare ID rename remains the resolution lane', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'ambiguous-old-path',
    });
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          primary: {
            name: 'primary',
            type: 'color',
            value: { type: 'color', source: '#fff' },
          },
          consumer: {
            name: 'consumer',
            type: 'color',
            value: { type: 'color', source: '{primary}' },
          },
        }),
      );
    });
    const selected = doc.variableStore.getVariableAtPath('s', 'primary');
    if (selected.kind !== 'Found') throw new Error('expected selected variable');
    const remoteId = asVariableId('var-remote-primary');
    const ySet = doc.ydoc.getMap<Y.Map<unknown>>('sets').get('s')!;
    const yVariables = ySet.get('variables') as Y.Map<Y.Map<unknown>>;
    const remote = new Y.Map<unknown>();
    remote.set('path', 'primary');
    remote.set('type', 'color');
    remote.set('value', { type: 'color', source: '#000' });
    yVariables.set(remoteId, remote);
    const owners = [selected.variableId, remoteId].sort();
    const before = Y.encodeStateAsUpdate(doc.ydoc);

    const report = await runAction(doc, (mutation) =>
      renameVariableWithConsumers(
        doc,
        mutation,
        selected.variableId,
        'primary',
        'renamed',
        {
          updateConsumers: true,
        },
      ),
    );

    expect(report).toEqual({
      oldPath: 'primary',
      newPath: 'renamed',
      variablesUpdated: [],
      nodesUpdated: [],
      conflict: true,
      failure: {
        ok: false,
        reason: 'VariableNameConflict',
        conflictingIds: owners,
      },
    });
    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...before]);
    expect(
      (
        getTestVariable(doc.variableStore, 's', 'consumer')!.value as {
          source: string;
        }
      ).source,
    ).toBe('{primary}');

    expect(doc.variableStore.renameVariable(selected.variableId, 'primary', 'renamed')).toEqual({
      ok: true,
    });
    expect(doc.variableStore.getNameConflicts()).toEqual([]);
    expect(doc.variableStore.getVariable(selected.variableId)?.path).toBe('renamed');
    await doc.destroy();
  });

  it('preserves InvalidName validation context in the exact failure union', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'rename-invalid-name',
    });
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          primary: {
            name: 'primary',
            type: 'color',
            value: { type: 'color', source: '#fff' },
          },
        }),
      );
    });
    const selected = doc.variableStore.getVariableAtPath('s', 'primary');
    if (selected.kind !== 'Found') throw new Error('expected selected variable');

    const report = await runAction(doc, (mutation) =>
      renameVariableWithConsumers(
        doc,
        mutation,
        selected.variableId,
        'primary',
        'bad.\uD800',
        {
          updateConsumers: true,
        },
      ),
    );

    expect(report).toMatchObject({
      conflict: true,
      failure: {
        ok: false,
        reason: 'InvalidName',
        validationError: 'Variable path must be well-formed UTF-16',
      },
    });
    await doc.destroy();
  });

  it('deep-freezes no-op reports without freezing caller-owned options', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'rename-no-op-freeze',
    });
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          primary: {
            name: 'primary',
            type: 'color',
            value: { type: 'color', source: '#fff' },
          },
        }),
      );
    });
    const selected = doc.variableStore.getVariableAtPath('s', 'primary');
    if (selected.kind !== 'Found') throw new Error('expected selected variable');
    const opts = { updateConsumers: true };

    const report = await runAction(doc, (mutation) =>
      renameVariableWithConsumers(
        doc,
        mutation,
        selected.variableId,
        'primary',
        'primary',
        opts,
      ),
    );

    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.variablesUpdated)).toBe(true);
    expect(Object.isFrozen(report.nodesUpdated)).toBe(true);
    expect(() => (report.variablesUpdated as string[]).push('changed')).toThrow();
    expect(Object.isFrozen(opts)).toBe(false);
    opts.updateConsumers = false;
    await doc.destroy();
  });

  it('throws a typed frozen invariant error with native cause when apply diverges', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'rename-invariant-error',
    });
    await doc.atomic('seed', () => {
      addTestSet(
        doc.variableStore,
        makeSet('s', {
          primary: {
            name: 'primary',
            type: 'color',
            value: { type: 'color', source: '#fff' },
          },
        }),
      );
    });
    const selected = doc.variableStore.getVariableAtPath('s', 'primary');
    if (selected.kind !== 'Found') throw new Error('expected selected variable');
    vi.spyOn(doc.variableStore, 'renameVariable').mockReturnValueOnce({
      ok: false,
      reason: 'StaleSource',
    });

    let caught: unknown;
    try {
      await runAction(doc, (mutation) =>
        renameVariableWithConsumers(
          doc,
          mutation,
          selected.variableId,
          'primary',
          'renamed',
          {
            updateConsumers: false,
          },
        ),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: 'VariableConsumerApplyInvariantFailed',
      failure: { stage: 'VariableRename', variableId: selected.variableId },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    await doc.destroy();
  });
});

function asVariableId(value: string) {
  return value as import('@repo/engine/variables').VariableId;
}
