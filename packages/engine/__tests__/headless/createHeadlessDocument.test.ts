import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createHeadlessDocument } from '@repo/engine/headless';
import { createNode } from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import { VariableStore } from '@repo/engine/variables';

type HeadlessDocument = ReturnType<typeof createHeadlessDocument>;
const DISPOSED_ERROR = /headless document.*disposed/i;

const GRAPH_PUBLIC_METHODS = [
  'destroy', 'setHooks', 'getNode', 'getAllNodes', 'getRootIds', 'getChildIds',
  'getChildEntries', 'getChildren', 'getParent', 'getAncestors', 'getDescendants',
  'getVersion', 'getStructuralVersion', 'getRecentChangedNodeIds',
  'getRecentTouchedComponents', 'batchUpdate', 'addNode', 'removeNode', 'removeNodeOnly',
  'moveNode', 'reorderChildren', 'updateNode', 'updateComponent', 'removeComponent',
  'updateCollectionItem', 'clearCollectionItemField', 'findCollectionItemIndex',
  'insertCollectionItem', 'removeCollectionItem', 'subscribeNode', 'subscribeChildren',
  'subscribeStructure', 'subscribeAll',
] as const satisfies readonly (keyof SceneGraph)[];

const GRAPH_READ_METHODS = new Set([
  'getNode', 'getAllNodes', 'getRootIds', 'getChildIds', 'getChildEntries', 'getChildren',
  'getParent', 'getAncestors', 'getDescendants', 'getVersion', 'getStructuralVersion',
  'findCollectionItemIndex',
]);

const VARIABLE_PUBLIC_METHODS = [
  'destroy', 'getVersion', 'subscribe', 'getSets', 'getSet', 'getSetOrder', 'addSet',
  'updateSet', 'removeSet', 'reorderSets', 'getSetStatus', 'setSetStatus', 'getVariable',
  'setVariable', 'removeVariable', 'renameVariable', 'getVariableMode', 'getVariableModes',
  'addVariableMode', 'updateVariableMode', 'removeVariableMode', 'getVariableCollection',
  'getVariableCollections', 'addVariableCollection', 'updateVariableCollection',
  'removeVariableCollection', 'getActiveVariableModes', 'setActiveVariableMode',
  'clearActiveVariableMode', 'clearAllActiveVariableModes', 'applySetStatusesFromActiveModes',
  'getFlatContext', 'getEnabledPaths', 'resolve', 'getContextWithOverrides', 'getBaseFontSize',
  'setBaseFontSize',
] as const satisfies readonly (keyof VariableStore)[];

const VARIABLE_READ_METHODS = new Set([
  'getVersion', 'getSets', 'getSet', 'getSetOrder', 'getSetStatus', 'getVariable',
  'getVariableMode', 'getVariableModes', 'getVariableCollection', 'getVariableCollections',
  'getActiveVariableModes', 'getFlatContext', 'getEnabledPaths', 'resolve',
  'getContextWithOverrides', 'getBaseFontSize',
]);

const GRAPH_STATEFUL_METHODS = GRAPH_PUBLIC_METHODS.filter((name) => !GRAPH_READ_METHODS.has(name));
const VARIABLE_STATEFUL_METHODS = VARIABLE_PUBLIC_METHODS.filter(
  (name) => !VARIABLE_READ_METHODS.has(name),
);

describe('createHeadlessDocument', () => {
  it('creates an empty live graph and variable store', () => {
    const document = createHeadlessDocument();

    expect(document.disposed).toBe(false);
    expect(document.graph.getAllNodes()).toHaveLength(0);
    expect(document.variables.getSets()).toHaveLength(0);

    document.dispose();
  });

  it('exposes a non-writable ownership surface while disposal remains live', () => {
    const document = createHeadlessDocument();
    const graph = document.graph;
    const variables = document.variables;

    expect(Object.isFrozen(document)).toBe(true);
    expect(Reflect.set(document, 'graph', variables)).toBe(false);
    expect(Reflect.set(document, 'variables', graph)).toBe(false);
    expect(Reflect.set(document, 'disposed', true)).toBe(false);
    expect(document.graph).toBe(graph);
    expect(document.variables).toBe(variables);
    expect(document.disposed).toBe(false);

    document.dispose();
    expect(document.disposed).toBe(true);
  });

  it('shares one Y.Doc between graph and variables', () => {
    const document = createHeadlessDocument();
    const listener = vi.fn();
    document.variables.subscribe(listener);

    document.graph.batchUpdate(() => {
      document.variables.addSet({ id: 'set', name: 'Set', variables: {} });
      expect(listener).not.toHaveBeenCalled();
    });

    expect(listener).toHaveBeenCalledOnce();
    document.dispose();
  });

  it('uses a neutral headless transaction origin for graph and variable writes', () => {
    const origins: unknown[] = [];
    const originalTransact = Y.Doc.prototype.transact;
    const transactSpy = vi
      .spyOn(Y.Doc.prototype, 'transact')
      .mockImplementation(function (this: Y.Doc, fn, origin) {
        origins.push(origin);
        return originalTransact.call(this, fn, origin);
      });
    let document: HeadlessDocument | undefined;

    try {
      document = createHeadlessDocument();
      document.graph.addNode({ ...createNode('rect'), id: 'rect' });
      expect(origins.length).toBeGreaterThan(0);
      expect(origins).toEqual(origins.map(() => ({ kind: 'headless' })));

      origins.length = 0;
      document.variables.addSet({ id: 'set', name: 'Set', variables: {} });
      expect(origins.length).toBeGreaterThan(0);
      expect(origins).toEqual(origins.map(() => ({ kind: 'headless' })));
    } finally {
      try {
        document?.dispose();
      } finally {
        transactSpy.mockRestore();
      }
    }
  });

  it('disposes idempotently', () => {
    const document = createHeadlessDocument();

    document.dispose();
    expect(document.disposed).toBe(true);
    expect(() => document.dispose()).not.toThrow();
  });

  it.each(GRAPH_STATEFUL_METHODS)('rejects graph.%s after disposal', (methodName) => {
    const document = createHeadlessDocument();
    document.dispose();

    expect(() => Reflect.apply(
      Reflect.get(document.graph, methodName) as (...args: unknown[]) => unknown,
      document.graph,
      [],
    )).toThrow(DISPOSED_ERROR);
  });

  it.each(VARIABLE_STATEFUL_METHODS)(
    'rejects variables.%s after disposal',
    (methodName) => {
      const document = createHeadlessDocument();
      document.dispose();

      expect(() => Reflect.apply(
        Reflect.get(document.variables, methodName) as (...args: unknown[]) => unknown,
        document.variables,
        [],
      )).toThrow(DISPOSED_ERROR);
    },
  );

  it('fails closed for an unknown future method', () => {
    const document = createHeadlessDocument();
    const futureMutation = vi.fn();
    Reflect.set(document.graph, 'futureMutation', futureMutation);
    document.dispose();

    expect(() => Reflect.apply(
      Reflect.get(document.graph, 'futureMutation') as (...args: unknown[]) => unknown,
      document.graph,
      [],
    )).toThrow(DISPOSED_ERROR);
    expect(futureMutation).not.toHaveBeenCalled();
  });

  it('releases active subscriptions during disposal without retaining raw unsubscribe', () => {
    const releaseGraph = vi.fn();
    const releaseVariables = vi.fn();
    const graphSubscribeSpy = vi
      .spyOn(SceneGraph.prototype, 'subscribeAll')
      .mockReturnValue(releaseGraph);
    const variablesSubscribeSpy = vi
      .spyOn(VariableStore.prototype, 'subscribe')
      .mockReturnValue(releaseVariables);
    let document: HeadlessDocument | undefined;

    try {
      document = createHeadlessDocument();
      const unsubscribeGraph = document.graph.subscribeAll(() => {});
      const unsubscribeVariables = document.variables.subscribe(() => {});

      document.dispose();
      expect(releaseGraph).toHaveBeenCalledOnce();
      expect(releaseVariables).toHaveBeenCalledOnce();

      expect(unsubscribeGraph).toThrow(DISPOSED_ERROR);
      expect(unsubscribeVariables).toThrow(DISPOSED_ERROR);
      expect(releaseGraph).toHaveBeenCalledOnce();
      expect(releaseVariables).toHaveBeenCalledOnce();
    } finally {
      try {
        document?.dispose();
      } finally {
        graphSubscribeSpy.mockRestore();
        variablesSubscribeSpy.mockRestore();
      }
    }
  });

  it('completes every cleanup step when an active release throws', () => {
    const releaseError = new Error('graph release failed');
    const releaseGraph = vi.fn(() => {
      throw releaseError;
    });
    const releaseVariables = vi.fn();
    const graphSubscribeSpy = vi
      .spyOn(SceneGraph.prototype, 'subscribeAll')
      .mockReturnValue(releaseGraph);
    const variablesSubscribeSpy = vi
      .spyOn(VariableStore.prototype, 'subscribe')
      .mockReturnValue(releaseVariables);
    const graphDestroySpy = vi.spyOn(SceneGraph.prototype, 'destroy');
    const variablesDestroySpy = vi.spyOn(VariableStore.prototype, 'destroy');
    const ydocDestroySpy = vi.spyOn(Y.Doc.prototype, 'destroy');
    let document: HeadlessDocument | undefined;

    try {
      document = createHeadlessDocument();
      const unsubscribeGraph = document.graph.subscribeAll(() => {});
      const unsubscribeVariables = document.variables.subscribe(() => {});

      let disposalError: unknown;
      try {
        document.dispose();
      } catch (error) {
        disposalError = error;
      }

      expect(disposalError).toBeInstanceOf(AggregateError);
      expect((disposalError as AggregateError).errors).toContain(releaseError);
      expect(document.disposed).toBe(true);
      expect(releaseGraph).toHaveBeenCalledOnce();
      expect(releaseVariables).toHaveBeenCalledOnce();
      expect(graphDestroySpy).toHaveBeenCalledOnce();
      expect(variablesDestroySpy).toHaveBeenCalledOnce();
      expect(ydocDestroySpy).toHaveBeenCalledOnce();
      expect(unsubscribeGraph).toThrow(DISPOSED_ERROR);
      expect(unsubscribeVariables).toThrow(DISPOSED_ERROR);

      expect(() => document!.dispose()).not.toThrow();
      expect(releaseGraph).toHaveBeenCalledOnce();
      expect(releaseVariables).toHaveBeenCalledOnce();
      expect(graphDestroySpy).toHaveBeenCalledOnce();
      expect(variablesDestroySpy).toHaveBeenCalledOnce();
      expect(ydocDestroySpy).toHaveBeenCalledOnce();
    } finally {
      try {
        document?.dispose();
      } finally {
        graphSubscribeSpy.mockRestore();
        variablesSubscribeSpy.mockRestore();
        graphDestroySpy.mockRestore();
        variablesDestroySpy.mockRestore();
        ydocDestroySpy.mockRestore();
      }
    }
  });

  it('rejects observer unsubscription after disposal', () => {
    const document = createHeadlessDocument();
    const unsubscribeGraph = document.graph.subscribeAll(() => {});
    const unsubscribeVariables = document.variables.subscribe(() => {});
    document.dispose();

    expect(unsubscribeGraph).toThrow(DISPOSED_ERROR);
    expect(unsubscribeVariables).toThrow(DISPOSED_ERROR);
  });

  it('keeps adapter destruction owned by HeadlessDocument', () => {
    const document = createHeadlessDocument();

    expect(() => document.graph.destroy()).toThrow(/owned by HeadlessDocument.*dispose/i);
    expect(() => document.variables.destroy()).toThrow(/owned by HeadlessDocument.*dispose/i);

    expect(document.disposed).toBe(false);
    document.graph.addNode({ ...createNode('rect'), id: 'still-live' });
    expect(document.graph.getNode('still-live')).toBeDefined();
    document.dispose();
  });
});
