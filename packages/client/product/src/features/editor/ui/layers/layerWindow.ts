import { AncestorLocks } from './lockedByAncestor';
import type { BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import type { LayerTreeItem } from './layerTreeProjection';

interface LeafRun {
  readonly start: number;
  readonly before: number;
  readonly nodes: readonly BaseNode[];
  readonly depth: number;
  readonly held: boolean;
}

/**
 * The rows of one render. Keep ordinary sibling leaves as a run of node
 * references. Only the current window needs their targets, keys and row
 * objects. No read goes back to a graph that may already have changed.
 */
export class LayerWindow {
  private readonly runs: LeafRun[] = [];
  private readonly rows: LayerTreeItem[] = [];
  private readonly held = new Set<number>();
  private readonly locks = new AncestorLocks();
  private total = 0;
  private readonly staged: (id: string) => boolean;

  constructor(staged: (id: string) => boolean) {
    this.staged = staged;
  }

  get length(): number {
    return this.total;
  }

  append(head: readonly LayerTreeItem[], leaves?: readonly BaseNode[]): void {
    // Locks propagate before filtering, including through a staged ancestor.
    for (const row of head) {
      const held = this.locks.visit(row);
      if (this.staged(row.node.id)) continue;
      if (held) this.held.add(this.total);
      this.rows.push(row);
      this.total++;
    }
    if (!leaves) return;
    const nodes = leaves.some((n) => this.staged(n.id))
      ? leaves.filter((n) => !this.staged(n.id))
      : leaves;
    if (nodes.length === 0) return;
    this.runs.push({
      start: this.total,
      nodes,
      depth: head[0]!.depth + 1,
      held: this.locks.holdsChildren,
      before: this.rows.length,
    });
    this.total += nodes.length;
  }

  /** Last run starting at or before this slot, even if it ended earlier. */
  private preceding(index: number): LeafRun | undefined {
    let lo = 0,
      hi = this.runs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.runs[mid]!.start <= index) lo = mid + 1;
      else hi = mid;
    }
    return this.runs[lo - 1];
  }

  lockedAt(index: number): boolean {
    const run = this.preceding(index);
    return run && index < run.start + run.nodes.length
      ? run.held
      : this.held.has(index);
  }

  at(index: number): LayerTreeItem | undefined {
    const run = this.preceding(index);
    if (!run) return this.rows[index];
    const offset = index - run.start;
    const node = run.nodes[offset];
    if (!node) return this.rows[run.before + offset - run.nodes.length];
    const target = nodeSceneTarget(node.id);
    return {
      node,
      depth: run.depth,
      target,
      key: sceneTargetKey(target),
      hasChildren: false,
      draggable: true,
    };
  }

  /** Reveal and Shift-click must not build every row above the target. */
  indexOfTarget(target: SceneTarget): number {
    const key = sceneTargetKey(target);
    let at = 0,
      offset = 0;
    for (const run of this.runs) {
      for (; at < run.before; at++)
        if (this.rows[at]!.key === key) return at + offset;
      if (target.kind === 'node') {
        const index = run.nodes.findIndex((node) => node.id === target.nodeId);
        if (index !== -1) return run.start + index;
      }
      offset += run.nodes.length;
    }
    for (; at < this.rows.length; at++)
      if (this.rows[at]!.key === key) return at + offset;
    return -1;
  }

  slice(from = 0, to = this.total): LayerTreeItem[] {
    if (this.runs.length === 0) return this.rows.slice(from, to);
    return Array.from({ length: to - from }, (_, i) => this.at(i + from)!);
  }
}
