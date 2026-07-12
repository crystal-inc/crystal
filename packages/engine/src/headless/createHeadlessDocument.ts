import * as Y from 'yjs';
import { SceneGraph } from '../scene/SceneGraph';
import { VariableStore } from '../variables/VariableStore';
import type { HeadlessDocument } from './types';

const GRAPH_READ_METHODS = new Set<keyof SceneGraph>([
  'getNode',
  'getAllNodes',
  'getRootIds',
  'getChildIds',
  'getChildEntries',
  'getChildren',
  'getParent',
  'getAncestors',
  'getDescendants',
  'getVersion',
  'getStructuralVersion',
  'findCollectionItemIndex',
]);

const VARIABLE_READ_METHODS = new Set<keyof VariableStore>([
  'getVersion',
  'getSets',
  'getSet',
  'getSetOrder',
  'getSetStatus',
  'getVariable',
  'getVariableMode',
  'getVariableModes',
  'getVariableCollection',
  'getVariableCollections',
  'getActiveVariableModes',
  'getFlatContext',
  'getEnabledPaths',
  'resolve',
  'getContextWithOverrides',
  'getBaseFontSize',
]);

const DISPOSED_WRITE_ERROR = 'Headless document is disposed; writes are no longer allowed';

interface ReleaseCell {
  release: (() => unknown) | null;
}

function guardAdapter<T extends object>(
  target: T,
  readMethods: ReadonlySet<keyof T>,
  isDisposed: () => boolean,
  ownerName: string,
  releaseCells: Set<ReleaseCell>,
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
        const isRead = readMethods.has(methodName);
        if (!isRead && isDisposed()) {
          throw new Error(DISPOSED_WRITE_ERROR);
        }
        if (property === 'destroy') {
          throw new Error(
            `${ownerName} is owned by HeadlessDocument; call HeadlessDocument.dispose() instead`,
          );
        }

        const result = Reflect.apply(value, innerTarget, args) as unknown;
        if (!isRead && typeof result === 'function') {
          const cell: ReleaseCell = { release: result as () => unknown };
          releaseCells.add(cell);
          return (...unsubscribeArgs: unknown[]) => {
            if (isDisposed()) throw new Error(DISPOSED_WRITE_ERROR);
            const release = cell.release;
            if (!release) return undefined;
            cell.release = null;
            releaseCells.delete(cell);
            return Reflect.apply(release, undefined, unsubscribeArgs);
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
  const releaseCells = new Set<ReleaseCell>();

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

  const graph = guardAdapter(
    rawGraph,
    GRAPH_READ_METHODS,
    () => disposed,
    'SceneGraph',
    releaseCells,
  );
  const variables = guardAdapter(
    rawVariables,
    VARIABLE_READ_METHODS,
    () => disposed,
    'VariableStore',
    releaseCells,
  );

  const document: HeadlessDocument = {
    graph,
    variables,
    get disposed() {
      return disposed;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const cell of releaseCells) {
        const release = cell.release;
        cell.release = null;
        release?.();
      }
      releaseCells.clear();
      rawGraph.destroy();
      rawVariables.destroy();
      ydoc.destroy();
    },
  };

  return Object.freeze(document);
}
