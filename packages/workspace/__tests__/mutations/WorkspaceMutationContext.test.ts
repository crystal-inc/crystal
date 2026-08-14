import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  parseVariableId,
  type OwnedVariablePreviewStore,
  type VariableStore,
} from '@repo/engine/variables';
import { WorkspaceTesting } from '../../src/testing';
import {
  WorkspaceActionRunner,
  type WorkspaceActionScope,
  type WorkspaceMutationContext,
} from '../../src/mutations';

describe('WorkspaceActionRunner', () => {
  it('exposes the exact frozen origin and closes rollback registration when the callback settles', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-action-scope' });
    const runner = new WorkspaceActionRunner(doc, { ownerId: 'scope-owner' });
    let retained!: WorkspaceActionScope;
    const rollback = vi.fn();
    let lateRegistrationError: unknown;

    const result = await runner.run('Scoped action', (_mutation, scope) => {
      retained = scope;
      expect(Object.isFrozen(scope)).toBe(true);
      expect(Object.isFrozen(scope.origin)).toBe(true);
      scope.onRollback(rollback);
      queueMicrotask(() => {
        try {
          scope.onRollback(() => undefined);
        } catch (cause) {
          lateRegistrationError = cause;
        }
      });
      return 'done';
    });

    expect(result).toMatchObject({ ok: true, value: 'done' });
    if (!result.ok) throw new Error('expected success');
    expect(retained.origin).toBe(result.origin);
    expect(rollback).not.toHaveBeenCalled();
    expect(lateRegistrationError).toBeInstanceOf(Error);
    expect(() => retained.onRollback(() => undefined)).toThrow(/no longer active/i);
    await doc.destroy();
  });

  it('runs rollback handlers in LIFO order before returning a body failure', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-rollback-handlers' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    const order: string[] = [];

    const result = await runner.run('Doomed with handlers', (mutation, scope) => {
      scope.onRollback(() => order.push('first'));
      scope.onRollback(() => order.push('second'));
      mutation.scene(page.id).addNode({ ...createTestNode('rect'), id: 'partial-handler' });
      throw new Error('body failed');
    });

    expect(result).toMatchObject({
      ok: false,
      error: { rolledBack: true, cause: expect.objectContaining({ message: 'body failed' }) },
    });
    expect(order).toEqual(['second', 'first']);
    expect(page.sceneGraph.getNode('partial-handler')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('runs rollback handlers when atomic commit cleanup fails after a successful body', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-commit-cleanup-handler' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    const rollback = vi.fn();
    const originalRemove = doc.undo.removeTrackedOrigin.bind(doc.undo);
    let injected = false;
    const removeSpy = vi
      .spyOn(doc.undo, 'removeTrackedOrigin')
      .mockImplementation((origin) => {
        if (!injected) {
          injected = true;
          throw new Error('commit cleanup failed');
        }
        originalRemove(origin);
      });

    try {
      const result = await runner.run('Commit cleanup failure', (mutation, scope) => {
        scope.onRollback(rollback);
        mutation.scene(page.id).addNode({ ...createTestNode('rect'), id: 'commit-partial' });
      });

      expect(result).toMatchObject({ ok: false, error: { rolledBack: true } });
      expect(rollback).toHaveBeenCalledOnce();
      expect(page.sceneGraph.getNode('commit-partial')).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      removeSpy.mockRestore();
      await doc.destroy();
    }
  });

  it('continues scene rollback and remaining handlers when one handler is async or throws', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-rollback-handler-failure' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    const order: string[] = [];

    const result = await runner.run('Broken rollback handler', (mutation, scope) => {
      scope.onRollback(() => order.push('first'));
      scope.onRollback((() => {
        order.push('async');
        return Promise.resolve();
      }) as () => void);
      scope.onRollback(() => order.push('last'));
      mutation.scene(page.id).addNode({ ...createTestNode('rect'), id: 'handler-failure-node' });
      throw new Error('primary action failure');
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        rolledBack: false,
        cause: expect.objectContaining({ message: 'primary action failure' }),
        cleanupErrors: expect.any(Array),
      },
    });
    if (result.ok) throw new Error('expected failure');
    expect(result.error.cleanupErrors).toHaveLength(1);
    expect(order).toEqual(['last', 'async', 'first']);
    expect(page.sceneGraph.getNode('handler-failure-node')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('commits one labeled command as one undo/redo item with immutable origin metadata', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-one-action' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc, { ownerId: 'test-owner' });

    const result = await runner.run('Add pair', (mutation) => {
      const scene = mutation.scene(page.id);
      scene.addNode({ ...createTestNode('rect'), id: 'a' });
      scene.addNode({ ...createTestNode('rect'), id: 'b' });
      return 2;
    });

    expect(result).toMatchObject({
      ok: true,
      value: 2,
      origin: {
        kind: 'local',
        ownerId: 'test-owner',
        sequence: 1,
        label: 'Add pair',
      },
    });
    if (!result.ok) throw new Error('expected success');
    expect(Object.isFrozen(result.origin)).toBe(true);
    expect(result.origin.actionId).toEqual(expect.any(String));
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Add pair');
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toBe(
      result.origin,
    );

    doc.undo.undo();
    expect(page.sceneGraph.getNode('a')).toBeUndefined();
    expect(page.sceneGraph.getNode('b')).toBeUndefined();
    doc.undo.redo();
    expect(page.sceneGraph.getNode('a')).toBeDefined();
    expect(page.sceneGraph.getNode('b')).toBeDefined();
    await doc.destroy();
  });

  it('invalidates the context and every retained scene capability after the callback', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-scope' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    let retainedContext!: WorkspaceMutationContext;
    let retainedScene!: SceneGraphLike;

    const result = await runner.run('Read only in scope', (mutation) => {
      retainedContext = mutation;
      retainedScene = mutation.scene(page.id);
      expect('run' in mutation).toBe(false);
      expect('atomic' in mutation).toBe(false);
      expect('ydoc' in mutation).toBe(false);
      expect('close' in mutation).toBe(false);
    });

    expect(result.ok).toBe(true);
    expect(() => retainedContext.scene(page.id)).toThrowError(
      'WorkspaceMutationContext is no longer active',
    );
    expect(() => retainedScene.getRootIds()).toThrowError(
      'WorkspaceMutationContext is no longer active',
    );
    await doc.destroy();
  });

  it('exposes one expiring variable capability inside the same atomic action', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'mutation-variable-capability',
    });
    const runner = new WorkspaceActionRunner(doc);
    let retained!: VariableStore;
    const variableId = parseVariableId('var-spacing');

    const result = await runner.run('Create token', (mutation) => {
      retained = mutation.variables();
      retained.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
      expect(
        retained.setVariable('tokens', variableId, {
          id: variableId,
          setId: 'tokens',
          path: 'spacing',
          name: 'spacing',
          type: 'number',
          value: { type: 'number', source: '8' },
        }).ok,
      ).toBe(true);
    });

    expect(result.ok).toBe(true);
    expect(doc.variableStore.getVariable(variableId)?.path).toBe('spacing');
    expect(doc.undo.undoStackLength).toBe(1);
    expect(() => retained.getVariable(variableId)).toThrowError(
      'WorkspaceMutationContext is no longer active',
    );
    doc.undo.undo();
    expect(doc.variableStore.getSet('tokens')).toBeUndefined();
    await doc.destroy();
  });

  it('expires writable sub-capabilities returned by a mutation capability', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'mutation-nested-variable-capability',
    });
    const runner = new WorkspaceActionRunner(doc);
    const variableId = parseVariableId('var-spacing');
    const owner = Symbol('retained-preview');
    let retainedPreview!: OwnedVariablePreviewStore;

    const result = await runner.run('Capture nested capability', (mutation) => {
      const store = mutation.variables();
      store.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
      store.setVariable('tokens', variableId, {
        id: variableId,
        setId: 'tokens',
        path: 'spacing',
        name: 'spacing',
        type: 'number',
        value: { type: 'number', source: '8' },
      });
      retainedPreview = store.getPreviewStore().forOwner(owner);
    });

    expect(result.ok).toBe(true);
    expect(() =>
      retainedPreview.set({
        ...doc.variableStore.getVariable(variableId)!,
        value: { type: 'number', source: '12' },
      }),
    ).toThrowError('WorkspaceMutationContext is no longer active');
    expect(doc.variableStore.getPreviewStore().hasPreviews()).toBe(false);
    await doc.destroy();
  });

  it('rolls back partial writes and does not publish a committed event on failure', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-rollback' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    const committed = vi.fn();
    runner.subscribeCommitted(committed);

    const result = await runner.run('Doomed', (mutation) => {
      mutation.scene(page.id).addNode({ ...createTestNode('rect'), id: 'partial' });
      throw new Error('boom');
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'WorkspaceActionFailed', rolledBack: true },
    });
    expect(page.sceneGraph.getNode('partial')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    expect(committed).not.toHaveBeenCalled();
    await doc.destroy();
  });

  it('publishes committed state before an external local-scene projector runs', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-project-after' });
    const page = doc.getPages()[0]!;
    const node = { ...createTestNode('rect'), id: 'rect' };
    page.sceneGraph.addNode(node);
    const localScene = new LocalScene(page.sceneGraph);
    const projection = localScene.forOwner(Symbol('preview'));
    projection.overrideNode(node.id, { appearance: { opacity: 0.5 } });
    const order: string[] = [];
    const runner = new WorkspaceActionRunner(doc);
    runner.subscribeCommitted(() => {
      order.push('project');
      expect(page.sceneGraph.getNode(node.id)?.components.appearance.opacity).toBe(0.25);
      expect(localScene.getEffectiveNode(node.id)?.components.appearance.opacity).toBe(0.5);
      projection.clear();
    });

    const result = await runner.run('Opacity', (mutation) => {
      order.push('action');
      mutation.scene(page.id).updateComponent(node.id, 'appearance', { opacity: 0.25 });
    });

    expect(result.ok).toBe(true);
    expect(order).toEqual(['action', 'project']);
    expect(localScene.getEffectiveNode(node.id)?.components.appearance.opacity).toBe(0.25);
    await doc.destroy();
  });

  it('rejects a nested user action without opening another undo item', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-nested' });
    const page = doc.getPages()[0]!;
    const runner = new WorkspaceActionRunner(doc);
    let nestedResult: Awaited<ReturnType<typeof runner.run>> | undefined;

    const outer = await runner.run('Outer', async (mutation) => {
      mutation.scene(page.id).addNode({ ...createTestNode('rect'), id: 'outer' });
      nestedResult = await runner.run('Inner', () => {
        throw new Error('nested callback must not execute');
      });
    });

    expect(outer.ok).toBe(true);
    expect(nestedResult).toMatchObject({
      ok: false,
      error: { code: 'NestedWorkspaceAction' },
    });
    expect(page.sceneGraph.getNode('outer')).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Outer');
    await doc.destroy();
  });

  it('publishes committed events after releasing the active-action scope', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'mutation-after-scope' });
    const runner = new WorkspaceActionRunner(doc);
    let followUp: Promise<Awaited<ReturnType<typeof runner.run>>> | undefined;
    const unsubscribe = runner.subscribeCommitted(() => {
      unsubscribe();
      followUp = runner.run('Follow up', () => undefined);
    });

    const first = await runner.run('First', () => undefined);

    expect(first.ok).toBe(true);
    await expect(followUp).resolves.toMatchObject({ ok: true });
    await doc.destroy();
  });
});
