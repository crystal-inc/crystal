import type { BaseNode, NodeComponents, NodeId } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';

export type { NodeId };

export interface LocalSceneChildEntry {
  readonly id: NodeId;
  readonly index: string;
  readonly node: BaseNode;
}

export interface LocalSceneSize {
  readonly ghosts: number;
  readonly reparents: number;
  readonly overrides: number;
  readonly hidden: number;
  readonly reorders: number;
}

/**
 * Ephemeral overlay scene — sits alongside the canonical SceneGraph without
 * ever mutating it. See spec: docs/superpowers/specs/2026-05-21-localscene-overlay-architecture-design.md
 */
export class LocalScene {
  private readonly ghosts = new Map<NodeId, BaseNode>();
  private readonly reparents = new Map<NodeId, NodeId>();
  private readonly overrides = new Map<NodeId, Partial<NodeComponents>>();
  private readonly hidden = new Set<NodeId>();
  private readonly indices = new Map<NodeId, string>();
  private readonly subscribers = new Set<() => void>();
  private enabled = true;

  constructor(private readonly mainScene: SceneGraphLike) {}

  isEmpty(): boolean {
    return (
      this.ghosts.size === 0 &&
      this.reparents.size === 0 &&
      this.overrides.size === 0 &&
      this.hidden.size === 0 &&
      this.indices.size === 0
    );
  }

  size(): LocalSceneSize {
    return {
      ghosts: this.ghosts.size,
      reparents: this.reparents.size,
      overrides: this.overrides.size,
      hidden: this.hidden.size,
      reorders: 0, // populated after mechanic #5 lands
    };
  }

  isEnabled(): boolean {
    return this.enabled;
  }
}
