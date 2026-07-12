import * as Y from 'yjs';
import { SceneGraph } from '../scene/SceneGraph';
import { VariableStore } from '../variables/VariableStore';
import type { HeadlessDocument } from './types';

const GRAPH_WRITE_METHODS = new Set<PropertyKey>([
  'batchUpdate',
  'addNode',
  'removeNode',
  'removeNodeOnly',
  'moveNode',
  'reorderChildren',
  'updateNode',
  'updateComponent',
  'removeComponent',
  'updateCollectionItem',
  'clearCollectionItemField',
  'insertCollectionItem',
  'removeCollectionItem',
]);

const VARIABLE_WRITE_METHODS = new Set<PropertyKey>([
  'addSet',
  'updateSet',
  'removeSet',
  'reorderSets',
  'setSetStatus',
  'setVariable',
  'removeVariable',
  'renameVariable',
  'addVariableMode',
  'updateVariableMode',
  'removeVariableMode',
  'addVariableCollection',
  'updateVariableCollection',
  'removeVariableCollection',
  'setActiveVariableMode',
  'clearActiveVariableMode',
  'clearAllActiveVariableModes',
  'applySetStatusesFromActiveModes',
  'setBaseFontSize',
]);

const DISPOSED_WRITE_ERROR = 'Headless document is disposed; writes are no longer allowed';

function guardWrites<T extends object>(
  target: T,
  methods: ReadonlySet<PropertyKey>,
  isDisposed: () => boolean,
): T {
  const guardedMethods = new Map<PropertyKey, unknown>();

  return new Proxy(target, {
    get(innerTarget, property) {
      const value = Reflect.get(innerTarget, property, innerTarget);
      if (typeof value !== 'function') return value;

      const cached = guardedMethods.get(property);
      if (cached) return cached;

      const method = (...args: unknown[]) => {
        if (methods.has(property) && isDisposed()) {
          throw new Error(DISPOSED_WRITE_ERROR);
        }
        return Reflect.apply(value, innerTarget, args);
      };
      guardedMethods.set(property, method);
      return method;
    },
  });
}

export function createHeadlessDocument(): HeadlessDocument {
  const ydoc = new Y.Doc();
  const origin = { kind: 'headless' } as const;
  let disposed = false;

  const rawGraph = new SceneGraph(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('nodes'),
    origin,
  );
  const rawVariables = new VariableStore(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('sets'),
    ydoc.getMap<Y.Map<unknown>>('modes'),
    ydoc.getMap<Y.Map<unknown>>('collections'),
    ydoc.getMap<string>('activeModes'),
    ydoc.getMap<string>('setStatuses'),
    origin,
  );

  const graph = guardWrites(rawGraph, GRAPH_WRITE_METHODS, () => disposed);
  const variables = guardWrites(rawVariables, VARIABLE_WRITE_METHODS, () => disposed);

  return {
    graph,
    variables,
    get disposed() {
      return disposed;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rawGraph.destroy();
      rawVariables.destroy();
      ydoc.destroy();
    },
  };
}
