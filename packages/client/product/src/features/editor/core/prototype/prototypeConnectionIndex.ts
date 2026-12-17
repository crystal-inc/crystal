import type { SceneGraph } from '@repo/engine/scene';
import { prototypeActionTarget } from '@repo/engine/nodes';
import { prototypeOf } from './prototypeTypes';

/** What the connection overlay draws from, and when it must redraw. */
export interface PrototypeConnectionSnapshot {
  /** Bumps whenever a source, a target or one of their ancestors changes. */
  readonly revision: number;
  /** Nodes carrying a prototype component (interactions or a flow start), in no order. */
  readonly sourceIds: readonly string[];
}

/** Bound on an ancestor walk, against a malformed parent chain. */
const MAX_ANCESTOR_STEPS = 1024;

/**
 * The page's prototype-bearing nodes, kept in step with the graph without
 * rescanning it: one full pass when the first listener arrives, then only the
 * nodes each batch names. A batch wakes listeners only when it touches a
 * source, a target or an ancestor of one — the boxes the overlay draws from —
 * so editing anywhere
 * else on a large page costs a set lookup per changed node.
 *
 * Owned by the graph (one per graph, through {@link prototypeConnectionIndex});
 * it holds a graph subscription only while something listens to it.
 */
export class PrototypeConnectionIndex {
  private readonly listeners = new Set<() => void>();
  private readonly sources = new Set<string>();
  private relevant = new Set<string>();
  private detach: (() => void) | null = null;
  private snapshot: PrototypeConnectionSnapshot = {
    revision: 0,
    sourceIds: [],
  };

  private readonly graph: SceneGraph;

  constructor(graph: SceneGraph) {
    this.graph = graph;
  }

  getSnapshot = (): PrototypeConnectionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.detach === null) this.attach();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.release();
    };
  };

  private attach(): void {
    this.sources.clear();
    for (const [id, node] of this.graph.getAllNodes()) {
      if (prototypeOf(node)) this.sources.add(id);
    }
    this.detach = this.graph.subscribeAll((dirtyIds) => this.onBatch(dirtyIds));
    // The listener arriving reads the fresh snapshot; nobody needs telling.
    this.publish(false);
  }

  private release(): void {
    this.detach?.();
    this.detach = null;
    this.sources.clear();
    this.relevant = new Set();
  }

  private onBatch(dirtyIds: ReadonlySet<string>): void {
    let changed = false;
    for (const id of dirtyIds) {
      const has = prototypeOf(this.graph.getNode(id)) !== undefined;
      if (has !== this.sources.has(id)) {
        if (has) this.sources.add(id);
        else this.sources.delete(id);
        changed = true;
      } else if (has || this.relevant.has(id)) {
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  private publish(notify = true): void {
    const relevant = new Set<string>();
    const addWithAncestors = (id: string) => {
      let current: string | null = id;
      for (
        let step = 0;
        current !== null && step < MAX_ANCESTOR_STEPS;
        step++
      ) {
        if (relevant.has(current)) return;
        relevant.add(current);
        current = this.graph.getNode(current)?.parentId ?? null;
      }
    };
    for (const id of this.sources) {
      addWithAncestors(id);
      for (const { action } of prototypeOf(this.graph.getNode(id))
        ?.interactions ?? []) {
        const target = prototypeActionTarget(action);
        // A missing target is still recorded: its arrival redraws the connection.
        if (target !== null) addWithAncestors(target);
      }
    }
    this.relevant = relevant;
    this.snapshot = {
      revision: this.snapshot.revision + 1,
      sourceIds: [...this.sources],
    };
    if (notify) for (const listener of this.listeners) listener();
  }
}

// One index per graph; it lives and goes with the graph (its owner).
const indexes = new WeakMap<SceneGraph, PrototypeConnectionIndex>();

/** The graph's prototype connection index. */
export function prototypeConnectionIndex(
  graph: SceneGraph,
): PrototypeConnectionIndex {
  let index = indexes.get(graph);
  if (!index) {
    index = new PrototypeConnectionIndex(graph);
    indexes.set(graph, index);
  }
  return index;
}
