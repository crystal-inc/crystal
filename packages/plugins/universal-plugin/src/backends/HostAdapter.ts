import type { HostId } from '../host';
import type { Capabilities } from '../capabilities';
import type { CornerRadius, NodeId, NodeKind, NodeSnapshot, Operation } from '../ir/operation';
import type { PageNodeRead, PageSnapshot, RichNodeSnapshot } from '../ir/read';
import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../effect';
import type { Constraints } from '../constraints';
import type { LayoutGrid } from '../layoutGrid';
import type { DegradeDetail } from '../degrade';
import type { ImageNodePropertiesPatch } from '../image';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../flexLayout';
import type { NeutralVariableValue, VariableRef, VariableSetRef } from '../variable';

export interface VariableHostAdapter<SetHandle, VariableHandle> {
  createSet(name: string): SetHandle;
  createVariable(set: SetHandle, name: string, value: NeutralVariableValue): VariableHandle;
  removeSet(set: SetHandle): void;
  assertSet(name: string): void;
  assertVariable(name: string, value: NeutralVariableValue): void;
}

export interface PluginDataHostAdapter<Handle> {
  setPrivate(handle: Handle, key: string, value: string): void;
  setShared(handle: Handle, namespace: string, key: string, value: string): void;
  assertPrivate(key: string, value: string): void;
  assertShared(namespace: string, key: string, value: string): void;
  checkpoint?(
    handle: Handle,
    op: Extract<Operation, { kind: 'set-private-plugin-data' | 'set-shared-plugin-data' }>,
  ): unknown;
  restore?(handle: Handle, checkpoint: unknown): void | Promise<void>;
}

export interface HostCommitContext<NodeHandle, SetHandle, VariableHandle> {
  readonly nodes: ReadonlyMap<NodeId, NodeHandle>;
  readonly variableSets: ReadonlyMap<VariableSetRef, SetHandle>;
  readonly variables: ReadonlyMap<VariableRef, VariableHandle>;
}

/**
 * The ENTIRE host-specific backend surface. The shared engine (`engine.ts`) owns
 * the op-kind dispatch, the atomic pre-flight, external-ref pre-hydration, and
 * the commit flow ONCE for every host; a new host writes ONLY this adapter.
 *
 * The mutating members (`createNode` / `set*` / `remove`) run in the engine's
 * apply pass. The pure validators (`assert*`) run in the engine's read-only
 * pre-flight over the WHOLE op stream BEFORE any mutation, so a stream that
 * degrades partway rejects before the first node is materialized (no orphan).
 * Each validator MUST throw EXACTLY what its paired mutator would throw.
 *
 * Each `set*` mutator returns the SOFT losses it incurred as {@link DegradeDetail}[]
 * (empty when lossless) — the engine's apply pass enriches each with `{ host, ref }`
 * and returns them from `commit`. A HARD "can't map" stays a thrown `Unavailable`,
 * caught by pre-flight; a soft loss lands the write AND reports the nuance. A new
 * degrade producer is a converter returning a non-empty array — no engine change.
 */
export interface HostAdapter<Handle, SetHandle = unknown, VariableHandle = unknown> {
  readonly host: HostId;
  readonly variables: VariableHostAdapter<SetHandle, VariableHandle>;
  readonly pluginData: PluginDataHostAdapter<Handle>;

  // --- create + mutate (used by the engine's apply pass) ---
  /** Create AND parent the node into the host's page/root; return the live handle. */
  createNode(kind: NodeKind): Handle;
  placeNode(handle: Handle, parent: Handle | null, index?: number): void;
  /**
   * Create a MAIN COMPONENT and parent it into the host's page/root.
   *
   * Its own method rather than a {@link NodeKind}, because no host makes one by
   * picking a primitive: figma → `figma.createComponent()`; crystal → a frame
   * carrying the component-variant marker. A host without a component model
   * throws `Unavailable`.
   */
  createComponent(): Handle;
  /**
   * Combine components that ALREADY EXIST into one component set.
   *
   * Shaped like {@link groupNodes} because that is what a set is on every host
   * that has one — figma's `combineAsVariants` takes the components and returns
   * the set. There is deliberately no "create an empty set": neither host can
   * make one, and pretending otherwise would put a broken node on the canvas.
   */
  createComponentSet(variants: readonly Handle[], parent: Handle | null, index?: number): Handle;
  /**
   * Create an INSTANCE of `component` and parent it into the host's page/root.
   *
   * The component is an argument and not a later write, because an instance
   * without it is not an instance — it is a detached copy, which is a different
   * node with the same picture.
   */
  createInstance(component: Handle): Handle;
  groupNodes(handles: readonly Handle[], parent: Handle | null, index?: number): Handle;
  ungroup(handle: Handle): void;
  setScalar(handle: Handle, prop: string, value: number | string | boolean): DegradeDetail[];
  setFills(handle: Handle, paints: Paint[]): DegradeDetail[];
  setStrokes(handle: Handle, strokes: Stroke[]): DegradeDetail[];
  /**
   * Replace the WHOLE effect array on a handle (the neutral `Effect[]` — every
   * kind). figma → `node.effects = [...]` (native ambient `Effect[]`); penpot →
   * PARTITIONS into `shape.shadows` + a single `shape.blur` (its two disjoint
   * effect surfaces); crystal → buffers the `effects` collection. A neutral
   * `backgroundBlur` throws on penpot (no background blur); the effect converters
   * have no lossy-continue case, so this returns `[]` on every host that maps.
   */
  setEffects(handle: Handle, effects: Effect[]): DegradeDetail[];
  setText(handle: Handle, characters: string): DegradeDetail[];
  setImageProperties(handle: Handle, value: ImageNodePropertiesPatch): DegradeDetail[];
  /** `null` REMOVES the container's auto layout — see the op's own doc. */
  setFlexLayout(handle: Handle, value: FlexLayoutConfig | null): DegradeDetail[];
  setFlexChild(handle: Handle, parent: Handle, value: FlexChildLayoutConfig): DegradeDetail[];
  setCorner(handle: Handle, value: CornerRadius): DegradeDetail[];
  /**
   * Set BOTH constraint axes on a handle (the neutral `{ horizontal, vertical }`).
   * figma → `node.constraints = { horizontal, vertical }` (neutral→figma enum);
   * penpot → `shape.constraintsHorizontal`/`constraintsVertical` (neutral→penpot
   * enums); crystal → buffers the `constraints` component. The 5-value model is
   * identical across hosts, so this never degrades (returns `[]`).
   */
  setConstraints(handle: Handle, value: Constraints): DegradeDetail[];
  /**
   * Replace the WHOLE layout-grid overlay array on a frame handle (the neutral
   * `LayoutGrid[]`). figma → `frame.layoutGrids = [...]` (neutral→figma grids);
   * penpot → `board.guides = [...]` (neutral→penpot column/row/square guides);
   * crystal → buffers the `layoutGrids` component. The neutral superset covers both
   * hosts, so this never degrades on a frame (returns `[]`); a non-frame host node rejects it.
   */
  setLayoutGrids(handle: Handle, value: LayoutGrid[]): DegradeDetail[];
  /**
   * Set ONE component/variant property on an instance handle (`defId` = the
   * property's stable host key). figma → `instance.setProperties({ [defId]: value })`;
   * crystal → buffers a `componentProperties.values[defId]` write; penpot → throws
   * `Unavailable` (its plugin API has no per-instance typed/variant setter).
   */
  setComponentProperty(handle: Handle, defId: string, value: string | boolean): DegradeDetail[];
  remove(handle: Handle): void;

  // --- pure validators (no handle; the engine's atomic pre-flight) ---
  assertNodeKind(kind: NodeKind): void;
  assertPlacement(index?: number): void;
  /** Mirror {@link createComponent} — throw EXACTLY what it would, handle-free. */
  assertComponent(): void;
  /** Mirror {@link createComponentSet} — throw EXACTLY what it would, handle-free. */
  assertComponentSet(count: number, index?: number): void;
  /** Mirror {@link createInstance} — throw EXACTLY what it would, handle-free. */
  assertInstance(): void;
  assertGroup(count: number, index?: number): void;
  assertUngroup(): void;
  /**
   * Mirror {@link setScalar} — throw EXACTLY what its mutator would, WITHOUT a
   * handle. Validates BOTH the prop NAME (the adapter's scalar allowlist) AND the
   * VALUE (via the shared `assertScalarValue` seam — today the neutral-16 blendMode
   * domain), so a constrained-domain scalar with a bad value is rejected in
   * pre-flight, before any node is written. Handle-dependent facts (a `clipContent`
   * target's container-ness) still surface at apply.
   */
  assertScalar(prop: string, value: number | string | boolean): void;
  assertFills(paints: Paint[]): void;
  assertStrokes(strokes: Stroke[]): void;
  /**
   * Mirror {@link setEffects} — throw EXACTLY what its mutator would, WITHOUT a
   * handle (a `backgroundBlur` on penpot, a >1-blur set on penpot). Handle-free,
   * so it runs in pre-flight before any node is materialized.
   */
  assertEffects(effects: Effect[]): void;
  assertText(characters: string): void;
  assertImageProperties(value: ImageNodePropertiesPatch): void;
  assertFlexLayout(value: FlexLayoutConfig | null): void;
  assertFlexChild(value: FlexChildLayoutConfig): void;
  assertCorner(value: CornerRadius): void;
  /** Mirror {@link setConstraints} — throw EXACTLY what its mutator would (nothing today: always mappable). */
  assertConstraints(value: Constraints): void;
  /** Mirror {@link setLayoutGrids} — throw EXACTLY what its mutator would (a bad grid pattern/color). */
  assertLayoutGrids(value: LayoutGrid[]): void;
  /** Mirror {@link setComponentProperty} — throw EXACTLY what its mutator would. */
  assertComponentProperty(defId: string, value: string | boolean): void;
  /** Read-only validation that depends on an already-resolved live target. */
  assertTarget?(handle: Handle, op: Operation): void;

  // --- optional immediate-host transaction journal ---
  /** Capture reversible state for a pre-existing handle before apply begins. */
  checkpoint?(handle: Handle): unknown;
  /** Restore a checkpoint after any later apply/flush failure. */
  restore?(handle: Handle, checkpoint: unknown): void | Promise<void>;

  // --- reads + identity ---
  /** Live handle for an already-existing node (external-ref pre-hydration); null when absent. */
  resolveExisting(id: NodeId): Promise<Handle | null>;
  /**
   * The INVERSE of {@link resolveExisting}: the host's real id for a live handle.
   *
   * Optional, and present only on an IMMEDIATE host — one whose `createNode`
   * hands back a node that already exists. A deferred host buffers the create
   * and has no id until `flush`, so it cannot answer this synchronously and
   * omits it rather than inventing one.
   *
   * It exists because a caller that creates a node through a `ref` otherwise has
   * no way to learn what the node is actually called, and matching the new node
   * up afterwards by where it landed would be a guess.
   */
  identify?(handle: Handle): NodeId;
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  newId(): NodeId;
  capabilities: Capabilities;

  // --- optional: deferred / command hosts ---
  /**
   * Optional. Deferred hosts (async command surfaces) buffer mutations during
   * apply and translate them to awaited host calls here, after the whole op
   * stream is applied. Immediate hosts (live-handle mutation) omit it.
   */
  flush?(ctx: HostCommitContext<Handle, SetHandle, VariableHandle>): Promise<void>;
  /** Compensate any writes performed by a failed flush. Called best-effort. */
  rollback?(ctx: HostCommitContext<Handle, SetHandle, VariableHandle>): Promise<void>;

  // --- optional: RICH read port (R1) — only session / reading hosts implement it ---
  //
  // The one-shot recorder path (figma / penpot adapters today) never reads richer
  // than the scalar `hydrate`, so it OMITS these — the existing sync run is
  // untouched. A reading host (crystal) implements them; an unmappable host paint /
  // stroke / effect on read throws a typed `Unavailable` (never a silent drop).
  /** The rich snapshot of one existing node, or `null` when absent. */
  getNodeRich?(id: NodeId): Promise<RichNodeSnapshot | null>;
  /** Every node in the page tree, optionally narrowed by a neutral predicate. */
  findAll?(filter?: (n: RichNodeSnapshot) => boolean): Promise<RichNodeSnapshot[]>;
  /** The current selection, rich. */
  getSelectionRich?(): Promise<RichNodeSnapshot[]>;
  /** The page root, rich (or `null` for an empty page). */
  getPageRoot?(): Promise<RichNodeSnapshot | null>;
  /**
   * One page's whole tree, by identity, placement and the values the neutral
   * model can carry.
   *
   * Separate from the rich port because it answers a different question: not
   * "what does this node look like" but "what is on this page, and where". A
   * host that can answer the second without the first (the one-shot recorder
   * adapters) implements this alone.
   *
   * `pageId` names a page other than the current one. A tool watching one page
   * has to keep reading THAT page after the user navigates away; re-reading
   * whatever happens to be open would silently start describing a different
   * document.
   */
  getPageSnapshot?(pageId?: string): Promise<PageSnapshot>;
  /**
   * The SAME read, narrowed to an id list.
   *
   * For a tool that is told WHICH nodes changed and does not want to pay for a
   * whole page to find out how. A node that is gone is simply absent, because an
   * id list is a question and "it is gone" is an answer to it.
   */
  getPageNodes?(ids: readonly NodeId[]): Promise<PageNodeRead>;
}
