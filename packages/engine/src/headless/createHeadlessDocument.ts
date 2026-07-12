import * as Y from 'yjs';
import { SceneGraph } from '../scene/SceneGraph';
import { VariableStore } from '../variables/VariableStore';
import type { HeadlessDocument } from './types';

const GRAPH_STATEFUL_METHODS = new Set<keyof SceneGraph>([
  'destroy',
  'setHooks',
  'getRecentChangedNodeIds',
  'getRecentTouchedComponents',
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
  'subscribeNode',
  'subscribeChildren',
  'subscribeStructure',
  'subscribeAll',
]);

const GRAPH_SUBSCRIPTION_METHODS = new Set<keyof SceneGraph>([
  'subscribeNode',
  'subscribeChildren',
  'subscribeStructure',
  'subscribeAll',
]);

const VARIABLE_STATEFUL_METHODS = new Set<keyof VariableStore>([
  'destroy',
  'subscribe',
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

const VARIABLE_SUBSCRIPTION_METHODS = new Set<keyof VariableStore>(['subscribe']);

const DISPOSED_WRITE_ERROR = 'Headless document is disposed; writes are no longer allowed';

function guardStatefulMethods<T extends object>(
  target: T,
  statefulMethods: ReadonlySet<keyof T>,
  subscriptionMethods: ReadonlySet<keyof T>,
  isDisposed: () => boolean,
  ownerName: string,
): T {
  const guardedMethods = new Map<PropertyKey, unknown>();

  return new Proxy(target, {
    get(innerTarget, property) {
      const value = Reflect.get(innerTarget, property, innerTarget);
      if (typeof value !== 'function') return value;

      const cached = guardedMethods.get(property);
      if (cached) return cached;

      const method = (...args: unknown[]) => {
        const methodName = property as keyof T;
        if (statefulMethods.has(methodName) && isDisposed()) {
          throw new Error(DISPOSED_WRITE_ERROR);
        }
        if (property === 'destroy') {
          throw new Error(
            `${ownerName} is owned by HeadlessDocument; call HeadlessDocument.dispose() instead`,
          );
        }

        const result = Reflect.apply(value, innerTarget, args) as unknown;
        if (subscriptionMethods.has(methodName) && typeof result === 'function') {
          return (...unsubscribeArgs: unknown[]) => {
            if (isDisposed()) throw new Error(DISPOSED_WRITE_ERROR);
            return Reflect.apply(result, undefined, unsubscribeArgs);
          };
        }
        return result;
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

  const graph = guardStatefulMethods(
    rawGraph,
    GRAPH_STATEFUL_METHODS,
    GRAPH_SUBSCRIPTION_METHODS,
    () => disposed,
    'SceneGraph',
  );
  const variables = guardStatefulMethods(
    rawVariables,
    VARIABLE_STATEFUL_METHODS,
    VARIABLE_SUBSCRIPTION_METHODS,
    () => disposed,
    'VariableStore',
  );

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
