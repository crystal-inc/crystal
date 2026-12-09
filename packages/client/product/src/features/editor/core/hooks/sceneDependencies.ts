import { useMemo, useSyncExternalStore } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  createSceneDependencies,
  isComponentChangeAffected,
  isSceneChangeAffected,
  wasUnderCoveredRoot,
  type SceneDependencies,
} from '../engine/sceneDependencies';

/**
 * One source subscription per graph or registry, fanned out to every tracker
 * reading it, so N inspector readers cost the source one listener. A listener
 * registry, not a cache: it lives exactly while a tracker is subscribed.
 */
type FanOut<T> = WeakMap<
  object,
  { readonly members: Set<(value: T) => void>; stop: () => void }
>;
const graphFanOut: FanOut<
  Parameters<Parameters<SceneGraph['subscribeAll']>[0]>[0]
> = new WeakMap();
const indexFanOut: FanOut<
  Parameters<
    Parameters<WorkspaceDoc['componentRegistry']['subscribeComponentIndex']>[0]
  >[0]
> = new WeakMap();

function joinShared<T>(
  fanOut: FanOut<T>,
  source: object,
  subscribe: (listener: (value: T) => void) => () => void,
) {
  return (member: (value: T) => void) => {
    let shared = fanOut.get(source);
    if (!shared) {
      const members = new Set<(value: T) => void>();
      shared = { members, stop: () => {} };
      fanOut.set(source, shared);
      shared.stop = subscribe((value) => {
        for (const listener of [...members]) listener(value);
      });
    }
    const joined = shared;
    joined.members.add(member);
    return () => {
      if (!joined.members.delete(member) || joined.members.size > 0) return;
      fanOut.delete(source);
      joined.stop();
    };
  };
}

/** Versions a dependency set is valid against. */
interface SceneDependencyStamp {
  readonly graph: number;
  readonly nonPosition: number;
  readonly structure: number;
  readonly components: number;
}

export interface SceneDependencyTrackerOptions {
  /** Re-reads the dependencies; omitted when a reader `adopt`s what it collected. */
  readonly collect?: (dependencies: SceneDependencies) => void;
  /** A batch that only moved nodes leaves this reader's answer unchanged. */
  readonly ignorePositionOnly?: boolean;
}

/**
 * Subscription state for one reader: a revision that moves only when a graph
 * batch or component-index change lands inside its dependencies. Not a cache:
 * the dependency set is replaced by every collection and lives with its owner,
 * the hook instance that created the tracker. Batches missed while unsubscribed
 * are detected by version and count as a change.
 */
export function createSceneDependencyTracker(
  doc: WorkspaceDoc,
  graph: SceneGraph | null,
  options: SceneDependencyTrackerOptions = {},
) {
  const { collect, ignorePositionOnly = false } = options;
  const stampNow = (): SceneDependencyStamp => ({
    graph: graph?.getVersion() ?? -1,
    nonPosition: graph?.getNonPositionVersion() ?? -1,
    structure: graph?.getStructuralVersion() ?? -1,
    components: doc.componentRegistry.getRevision(),
  });
  const recollect = () => {
    const next = createSceneDependencies();
    if (graph) collect?.(next);
    return next;
  };
  let revision = 0;
  let dependencies = collect ? recollect() : createSceneDependencies();
  let observed = stampNow();
  // The scene as of `observed`: an immutable snapshot, so a removal or move out
  // of a covered subtree can be read back after the batch that made it.
  let previousNodes: ReadonlyMap<string, BaseNode> =
    graph?.getAllNodes() ?? new Map();
  const listeners = new Set<() => void>();
  let detach: (() => void) | null = null;
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  const invalidate = () => {
    revision += 1;
    if (collect) {
      dependencies = recollect();
      syncIndex();
    }
    emit();
  };
  let attached = false;
  let stopIndex: (() => void) | null = null;
  // Only a reader of instances or the set list listens to the component index.
  const syncIndex = () => {
    const needed =
      attached &&
      graph !== null &&
      (dependencies.instances.size > 0 ||
        dependencies.structureSubtrees.size > 0 ||
        dependencies.componentSetList);
    if (needed === (stopIndex !== null)) return;
    if (!needed) {
      stopIndex!();
      stopIndex = null;
      return;
    }
    const registry = doc.componentRegistry;
    stopIndex = joinShared(indexFanOut, registry, (listener) =>
      registry.subscribeComponentIndex(listener),
    )((change) => {
      observed = { ...observed, components: stampNow().components };
      if (graph && isComponentChangeAffected(doc, graph, dependencies, change))
        invalidate();
    });
  };
  const attach = () => {
    if (!graph) return () => {};
    const stopGraph = joinShared(graphFanOut, graph, (listener) =>
      graph.subscribeAll(listener),
    )((dirty) => {
      const previous = observed;
      observed = stampNow();
      const before = previousNodes;
      previousNodes = graph.getAllNodes();
      if (!graph.hasCompleteShadowProjection()) return invalidate();
      const structural = previous.structure !== observed.structure;
      if (
        !isSceneChangeAffected(graph, dependencies, dirty) &&
        !(
          structural &&
          dependencies.structureSubtrees.size > 0 &&
          wasUnderCoveredRoot(before, dependencies, dirty)
        )
      )
        return;
      // A reparent keeps the non-position epoch but moves the structure.
      if (
        ignorePositionOnly &&
        previous.nonPosition === observed.nonPosition &&
        previous.structure === observed.structure
      )
        return;
      invalidate();
    });
    attached = true;
    syncIndex();
    return () => {
      attached = false;
      try {
        stopGraph();
      } finally {
        syncIndex();
      }
    };
  };
  const stale = (stamp: SceneDependencyStamp) => {
    const now = stampNow();
    return now.graph !== stamp.graph || now.components !== stamp.components;
  };
  return {
    getRevision: () => revision,
    /** Versions an aggregation about to run will read. */
    stamp: stampNow,
    /** Installs what a reader read, or is still reading: a set a running walk
     * keeps filling is judged live by every later batch. */
    adopt(collected: SceneDependencies, stamp: SceneDependencyStamp) {
      dependencies = collected;
      observed = stamp;
      if (graph) previousNodes = graph.getAllNodes();
      syncIndex();
      // A change between that render and its commit was judged against the
      // previous set; re-read rather than trust it.
      if (detach && stale(stamp)) invalidate();
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      if (listeners.size === 1) {
        try {
          detach = attach();
        } catch (error) {
          listeners.delete(notify);
          throw error;
        }
        if (stale(observed)) {
          observed = stampNow();
          if (graph) previousNodes = graph.getAllNodes();
          invalidate();
        }
      }
      return () => {
        if (!listeners.delete(notify) || listeners.size > 0) return;
        detach?.();
        detach = null;
      };
    },
  };
}

/**
 * A revision of what `collect` reads, keyed by `key`: the exact identity of
 * everything `collect` closes over. Unrelated graph batches, structural ones
 * included, leave it unchanged.
 */
export function useSceneDependencyRevision(
  doc: WorkspaceDoc,
  graph: SceneGraph | null,
  key: string,
  collect: (dependencies: SceneDependencies, graph: SceneGraph) => void,
  ignorePositionOnly = false,
): number {
  const tracker = useMemo(
    () =>
      createSceneDependencyTracker(doc, graph, {
        collect: (dependencies) => {
          if (graph) collect(dependencies, graph);
        },
        ignorePositionOnly,
      }),
    // `key` stands for everything `collect` reads besides doc and graph.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, graph, key, ignorePositionOnly],
  );
  return useSyncExternalStore(
    tracker.subscribe,
    tracker.getRevision,
    tracker.getRevision,
  );
}
