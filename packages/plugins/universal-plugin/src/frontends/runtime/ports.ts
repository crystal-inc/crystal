/**
 * The structural mirror of `@repo/workspace`'s `WorkspaceEvents` that the SDK's
 * runtime consumes — NEUTRAL by construction, so `@crystal/universal-plugin` never imports
 * `@repo/workspace` (same rule the read model in `ir/read.ts` and the crystal
 * backend surface follow).
 *
 * `WorkspaceEventsLike` is the port the {@link import('./events').createEventsHub}
 * pumps: the host (apps/web) hands it a real `WorkspaceSurface.events`, which is
 * assignable BY STRUCTURE (branded `NodeId` ⊂ `string`, a `BaseNode` node ⊂
 * `unknown`). The mirror carries only the five streams the events hub reads —
 * the surface's `viewportChanged` / `toolChanged` / `variableChanged` / `awareness`
 * are intentionally absent (no neutral event kind is backed by them yet).
 *
 * Method (not arrow) syntax is deliberate: the workspace declares these with
 * method syntax too, so a real `WorkspaceEvents` stays assignable to this mirror
 * under TypeScript's bivariant method-parameter check (the `filter` param types
 * differ structurally but reconcile bivariantly).
 */

/** Mirrors `SubscriptionOptions` — the abort handle a stream honors. */
export interface SubscriptionOptionsLike {
  signal?: AbortSignal;
}

/** Mirrors `NodeFilter` — never consumed by the events hub (it passes `undefined`), present only so the port shape matches. */
export interface NodeFilterLike {
  type?: string | readonly string[];
  hasComponent?: string | readonly string[];
  custom?: (node: never) => boolean;
}

// ── Neutral event shapes (structural mirrors of the workspace event payloads) ──
export interface NodeAddedEventLike {
  kind: 'nodeAdded';
  nodeId: string;
  node?: unknown;
}
export interface NodeChangedEventLike {
  kind: 'nodeChanged';
  nodeId: string;
  changedKeys: readonly string[];
}
export interface NodeRemovedEventLike {
  kind: 'nodeRemoved';
  nodeId: string;
}
export interface SelectionChangedEventLike {
  kind: 'selectionChanged';
  selectedIds: readonly string[];
  hoveredId: string | null;
}
export interface PageChangedEventLike {
  kind: 'pageChanged';
  activePageId: string;
}

/**
 * The subset of `WorkspaceEvents` the events hub subscribes to. A real
 * `WorkspaceSurface.events` satisfies this structurally.
 */
export interface WorkspaceEventsLike {
  nodeAdded(
    filter?: NodeFilterLike,
    opts?: SubscriptionOptionsLike,
  ): AsyncIterable<NodeAddedEventLike>;
  nodeChanged(
    filter?: NodeFilterLike,
    opts?: SubscriptionOptionsLike,
  ): AsyncIterable<NodeChangedEventLike>;
  nodeRemoved(
    filter?: NodeFilterLike,
    opts?: SubscriptionOptionsLike,
  ): AsyncIterable<NodeRemovedEventLike>;
  selectionChanged(
    opts?: SubscriptionOptionsLike,
  ): AsyncIterable<SelectionChangedEventLike>;
  pageChanged(
    opts?: SubscriptionOptionsLike,
  ): AsyncIterable<PageChangedEventLike>;
}
