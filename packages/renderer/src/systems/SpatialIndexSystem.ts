import { createCacheScope } from '@repo/shared';
import { beginCanonicalSelectionSpatialFold } from '../core/CanonicalSelectionSpatialFold';
// packages/renderer/src/systems/SpatialIndexSystem.ts
import {
  getNodeRotatedVisualBounds,
  nodeWorldAffine,
  type Affine2D,
  type Bounds,
  type SpatialIndex,
} from '@repo/engine/geometry';
import {
  getParentingConfig,
  hasComponent,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import {
  isComponentIndexChangeSource,
  readStillInstances,
  visitSceneHierarchy,
  type ComponentIndexReader,
  type LocalScene,
  type SceneChangeReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import { repaintsOnlyFills, touchesOnlyFills } from '../core/nodeTouches';
import type { LandingPreparer } from '../core/arrivalStaging/types';
import { holdsStaged } from '../core/arrivalStaging/holdsStaged';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import {
  instanceAwareNodeBounds,
  type RendererSceneRead,
} from '../selection/projectSceneSelection';
import { insertionIndexBounds } from '../rendering/helpers/insertionTargetBounds';
import { projectedSceneGraph } from '../rendering/helpers/projectedSceneGraph';
import {
  createInstanceLayoutNodeProjector,
  createInstanceTextLayoutProjection,
} from './sceneGeometry/instanceTextLayoutProjection';
import { textMetricsResourceVersion } from './sceneGeometry/textIntrinsicSize';
import {
  committedHierarchy,
  componentSourceConsumers,
  owningComponentSetIds,
} from './sceneGeometry/componentSourceConsumers';
import {
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
} from '../text-metrics/types';

const ALL_SENTINEL = '__all__';

/** Include active-page instances whose effective root geometry comes from a dirty source set. */
export function expandComponentGeometryDirtyIds(
  graph: SceneGraphLike,
  pageId: string,
  components: ComponentIndexReader,
  dirtyIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (dirtyIds.has(ALL_SENTINEL)) return dirtyIds;
  const sourceSetIds = owningComponentSetIds(
    committedHierarchy(graph),
    dirtyIds,
  );
  if (sourceSetIds.size === 0) return dirtyIds;
  const expanded = new Set(dirtyIds);
  for (const id of componentSourceConsumers(
    { pageId, graph, components },
    sourceSetIds,
  ))
    expanded.add(id);
  return expanded;
}

/**
 * Bring `index` in step with the scene for the given dirty node ids.
 *
 * Two modes:
 * - **Full rebuild** when `dirtyIds` contains the `'__all__'` sentinel (page
 *   switch / initial sync): bulk-load every node's rotated visual AABB.
 * - **Incremental** otherwise: for each dirty id, either remove it (gone from
 *   the graph) or update its AABB. Every removed node is its own dirty id
 *   (a recursive removal deletes each victim and journals each one, locally,
 *   remotely and through undo) so nothing else needs sweeping. A node whose
 *   own placement may have changed cascades to its descendants: a parent's
 *   transform moves every descendant's WORLD box with no per-child signal.
 *
 * `nodeTouches` is the frame's per-id component precision (absent = full).
 */
export function reconcileSpatialIndex(
  graph: SceneGraphLike,
  index: SpatialIndex,
  dirtyIds: ReadonlySet<string>,
  nodeBounds: (id: string) => Bounds = (id) =>
    getNodeRotatedVisualBounds(graph, id),
  shouldIndex: (id: string) => boolean = () => true,
  nodeTouches?: NodeTouches,
  /** Bounds inside an off-canvas subtree do not need to be updated. */
  isStaged?: (id: string) => boolean,
): void {
  if (dirtyIds.has(ALL_SENTINEL)) {
    const allNodes = graph.getAllNodes();
    const entries: [string, ReturnType<typeof getNodeRotatedVisualBounds>][] =
      [];
    for (const id of allNodes.keys()) {
      if (shouldIndex(id)) entries.push([id, nodeBounds(id)]);
    }
    index.bulkLoad(entries);
    return;
  }

  // Cascade: a parent move shifts descendants' world AABBs with no per-child
  // dirty signal, so each descendant's bounds are re-derived from the current
  // graph. Once, however many of its ancestors are dirty with it.
  for (const id of staleSubtrees(graph, dirtyIds, nodeTouches, isStaged)) {
    if (!graph.getNode(id)) index.remove(id);
    else if (shouldIndex(id)) index.update(id, nodeBounds(id));
    else index.remove(id);
  }
}

type NodeTouches = ReadonlyMap<string, ReadonlySet<keyof NodeComponents>>;

/** The dirty ids whose change can move a box: a fill has no reach of its own. */
function idsWithMovedBoxes(dirty: DirtyFlags): ReadonlySet<string> {
  const moved = new Set<string>();
  for (const id of dirty.nodes)
    if (!touchesOnlyFills(dirty.nodeTouches.get(id))) moved.add(id);
  return moved;
}

/**
 * Whether a change can move a node's descendants. They are placed through
 * their ancestors' local affines, and `nodeLocalAffine` reads `transform`
 * alone; an unclassified (full) change may have reparented the node.
 */
function movesDescendants(
  touched: ReadonlySet<keyof NodeComponents> | undefined,
): boolean {
  return (
    touched === undefined || touched.size === 0 || touched.has('transform')
  );
}

/**
 * The dirty ids, plus every descendant of a dirty id whose change can move
 * them, each once. Ids gone from the graph are kept so the caller drops them.
 */
function staleSubtrees(
  graph: SceneGraphLike,
  dirtyIds: Iterable<string>,
  nodeTouches?: NodeTouches,
  isStaged?: (id: string) => boolean,
): ReadonlySet<string> {
  const stale = new Set<string>();
  const cascaded = new Set<string>();
  for (const id of dirtyIds) {
    stale.add(id);
    // Reached as a descendant of an earlier cascade: so is its subtree.
    if (cascaded.has(id) || !graph.getNode(id)) continue;
    if (nodeTouches && !movesDescendants(nodeTouches.get(id))) continue;
    if (isStaged?.(id)) continue;
    cascaded.add(id);
    if (isStaged) {
      visitSceneHierarchy(graph.getChildIds(id), (childId) => {
        if (cascaded.has(childId) || isStaged(childId)) return;
        stale.add(childId);
        cascaded.add(childId);
        return graph.getChildIds(childId);
      });
    } else {
      for (const desc of graph.getDescendants(id)) {
        stale.add(desc.id);
        cascaded.add(desc.id);
      }
    }
  }
  return stale;
}

/**
 * Bring an index fully built at the graph's current version in step with a
 * whole-scene resync, re-deriving only what can have moved since: `staleIds`
 * and their subtrees. Every other box is the one a full build would derive
 * again. A large stale set is folded into one bulk load that keeps the other
 * boxes, so the tree is the one a full rebuild would load.
 */
function reconcileFreshIndex(
  graph: SceneGraphLike,
  index: SpatialIndex,
  staleIds: ReadonlySet<string>,
  nodeBounds: (id: string) => Bounds,
  shouldIndex: (id: string) => boolean,
  isStaged?: (id: string) => boolean,
): void {
  const stale = staleSubtrees(graph, staleIds, undefined, isStaged);
  if (stale.size * 2 < (graph.getNodeCount?.() ?? graph.getAllNodes().size)) {
    for (const id of stale) {
      if (!graph.getNode(id)) index.remove(id);
      else if (shouldIndex(id)) index.update(id, nodeBounds(id));
      else index.remove(id);
    }
    return;
  }
  const entries: [string, Bounds | null][] = [];
  for (const id of graph.getAllNodes().keys()) {
    if (shouldIndex(id))
      entries.push([id, stale.has(id) ? nodeBounds(id) : null]);
  }
  index.bulkLoadKeeping(entries);
}

/**
 * The committed graph as its derived geometry settles it: canonical nodes
 * with only derived-background overrides (a hug frame's measured size, text
 * that grew to fit), never a gesture or remote preview. The spatial index
 * holds THESE bounds, so pointing can search them through the index instead
 * of scanning every derived node linearly; previews stay with the drawn
 * scene's own search. The committed graph itself when nothing is derived.
 */
export function settledSceneGraph(
  graph: SceneGraphLike,
  localScene: LocalScene | undefined,
): SceneGraphLike {
  if (
    !localScene ||
    !localScene.isBasedOn(graph) ||
    !localScene.hasDerivedBackground()
  )
    return graph;
  // Membership stays canonical: derived geometry adds and removes no node.
  return projectedSceneGraph(graph, (id) => localScene.getSettledNode(id), {
    getAllNodes: () => graph.getAllNodes(),
  });
}

function canBeInsertionTarget(graph: SceneGraphLike, id: string): boolean {
  const node = graph.getNode(id);
  return !!node && getParentingConfig(node).acceptsChildren;
}

export function reconcileInsertionIndex(
  graph: SceneGraphLike,
  index: SpatialIndex,
  dirtyIds: ReadonlySet<string>,
  nodeTouches?: NodeTouches,
  shouldIndex: (id: string) => boolean = () => true,
  isStaged?: (id: string) => boolean,
): void {
  reconcileSpatialIndex(
    graph,
    index,
    dirtyIds,
    (id) => insertionIndexBounds(graph, id),
    (id) => shouldIndex(id) && canBeInsertionTarget(graph, id),
    nodeTouches,
    isStaged,
  );
}

/** A landing's boxes, derived ahead of its reveal (see `prepareLanding`). */
interface PreparedLanding {
  readonly roots: readonly string[];
  /** The landing's members, live: a node staged under one later joins it. */
  readonly members: ReadonlySet<string>;
  /** The landing is one operation, however many steps derive it. */
  readonly instanceTrees: RendererSceneRead['memo'];
  /** Members, parents first; a member added later is appended. */
  readonly order: string[];
  /** `order` as a set. */
  readonly ordered: Set<string>;
  cursor: number;
  readonly bounds: Map<string, Bounds>;
  /** `null`: not an insertion target. */
  readonly insertion: Map<string, Bounds | null>;
  /** The settled node each box was derived from: what a change is held to. */
  readonly reads: Map<string, BaseNode | undefined>;
  /** The roots' ancestors outside the landing, as read: they place it. */
  readonly anchors: Map<string, BaseNode | undefined>;
  /** Where the roots' parents stood, as geometry had settled them. */
  readonly placement: ReadonlyMap<string, Affine2D>;
  /** Instances: their boxes follow sources anywhere on the page. */
  readonly instances: Set<string>;
  /** Boxes to derive again before the landing is ready. */
  readonly stale: Set<string>;
}

/**
 * Whether `after` derives the box `before` did: the same type, parent and
 * components. A box reads no name, so a rename keeps it; a transform an
 * overlay rebuilt with the same values does too.
 */
function sameBoxInputs(
  before: BaseNode | undefined,
  after: BaseNode | undefined,
): boolean {
  if (before === after) return true;
  if (before === undefined || after === undefined) return false;
  if (before.type !== after.type || before.parentId !== after.parentId)
    return false;
  const a = before.components;
  const b = after.components;
  const keys = Object.keys(a) as (keyof NodeComponents)[];
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (Object.is(a[key], b[key])) continue;
    if (key === 'transform' && sameFields(a.transform, b.transform)) continue;
    return false;
  }
  return true;
}

function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.is(a[key], b[key]));
}

const NO_ANCHOR = undefined;

/**
 * Hold a prepared landing to this frame's changes: a box a change can move
 * derives again, and false when a change moves what places the whole landing.
 * A node staged under a member since joins its order.
 */
function keepPreparedLanding(
  prepared: PreparedLanding,
  ids: ReadonlySet<string>,
  graph: SceneGraphLike,
  settled: SceneGraphLike,
): boolean {
  for (const id of ids) {
    if (id === ALL_SENTINEL) return false;
    if (prepared.anchors.has(id)) {
      const now = graph.getNode(id);
      if (!sameBoxInputs(prepared.anchors.get(id), now)) return false;
      prepared.anchors.set(id, now);
      continue;
    }
    if (prepared.ordered.has(id)) {
      if (!prepared.reads.has(id)) {
        // Derived later, from what it is then.
        if (graph.getNode(id) === undefined) return false;
        continue;
      }
      const now = settled.getNode(id);
      if (now === undefined) return false;
      if (!sameBoxInputs(prepared.reads.get(id), now))
        staleSubtree(prepared, graph, id);
      else prepared.reads.set(id, now);
      continue;
    }
    if (prepared.members.has(id)) {
      if (!appendStagedSubtree(prepared, graph, id)) return false;
    }
    // One not derived yet is derived when the walk reaches it.
    if (prepared.instances.size === 0 || !mayMoveInstances(graph, id)) continue;
    for (const instance of prepared.instances)
      if (prepared.bounds.has(instance)) prepared.stale.add(instance);
  }
  return true;
}

/**
 * Hold a prepared landing to what geometry settled after this frame's changes
 * were noted: a text whose content changed takes its new size only then.
 */
function followSettledMembers(
  prepared: PreparedLanding,
  ids: Iterable<string>,
  graph: SceneGraphLike,
  settled: SceneGraphLike,
): void {
  for (const id of ids)
    if (
      prepared.reads.has(id) &&
      !sameBoxInputs(prepared.reads.get(id), settled.getNode(id))
    )
      staleSubtree(prepared, graph, id);
}

/** Where the parents of `roots` stand: they carry every box under them. */
function rootPlacement(
  roots: readonly string[],
  settled: SceneGraphLike,
): Map<string, Affine2D> {
  const placement = new Map<string, Affine2D>();
  for (const root of roots) {
    const parentId = settled.getNode(root)?.parentId ?? null;
    if (parentId !== null && !placement.has(parentId))
      placement.set(parentId, nodeWorldAffine(settled, parentId));
  }
  return placement;
}

/** Whether a change can reach what an instance draws (set content, or a node gone). */
function mayMoveInstances(graph: SceneGraphLike, id: string): boolean {
  const seen = new Set<string>();
  let node = graph.getNode(id);
  if (node === undefined) return true;
  while (node !== undefined && !seen.has(node.id)) {
    if (
      hasComponent(node, 'componentSet') ||
      hasComponent(node, 'componentVariant')
    )
      return true;
    seen.add(node.id);
    node = node.parentId === null ? undefined : graph.getNode(node.parentId);
  }
  return false;
}

/**
 * A box reads its own node and its ancestors (an instance also reads its
 * sources, see `instances`), so a change to a derived member moves its own
 * box and the boxes under it: those derive again, the rest stand.
 */
function staleSubtree(
  prepared: PreparedLanding,
  graph: SceneGraphLike,
  id: string,
): void {
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (!prepared.ordered.has(current)) continue;
    if (prepared.reads.has(current)) prepared.stale.add(current);
    for (const child of graph.getChildIds(current)) stack.push(child);
  }
}

/**
 * A node staged under a prepared member since: append it (and whatever else
 * new under it) to the order, parents first. False when it does not hang
 * from the prepared order (a new root): the landing is prepared again.
 */
function appendStagedSubtree(
  prepared: PreparedLanding,
  graph: SceneGraphLike,
  id: string,
): boolean {
  let top = id;
  const seen = new Set<string>();
  for (;;) {
    const parentId = graph.getNode(top)?.parentId ?? null;
    if (parentId === null || seen.has(parentId)) return false;
    if (prepared.ordered.has(parentId)) break;
    if (!prepared.members.has(parentId)) return false;
    seen.add(top);
    top = parentId;
  }
  const stack = [top];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const node = graph.getNode(current);
    if (
      node === undefined ||
      !prepared.members.has(current) ||
      prepared.ordered.has(current)
    )
      continue;
    prepared.order.push(current);
    prepared.ordered.add(current);
    if (node.components.instance !== undefined) prepared.instances.add(current);
    const children = graph.getChildIds(current);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!);
  }
  return true;
}

/**
 * Maintains the `SpatialIndex` from scene changes each frame. Hit-test
 * consumers (SelectionHandler / NodeDragInteraction candidate pre-filtering)
 * read it at pointer-event time, so it only needs to be current as of the last
 * completed frame. It does have to run after Scene Geometry: the index holds
 * settled (derived) bounds, and that system refeeds the ids it derived into
 * the same frame's dirty flags.
 */
const MAX_INSERTION_INDEX_CHANGES = 4096;

export class SpatialIndexSystem implements EngineSystem {
  readonly name = 'spatialIndex';
  private context!: SharedEngineContext;
  private unsubscribeComponents: () => void = () => {};
  private unsubscribeStaging: () => void = () => {};
  private readonly cacheScope = createCacheScope();
  /**
   * Committed ids changed since the insertion index was stamped: pending
   * delivery from one change reader on the indexed graph, emptied at every
   * stamp, so bounded by the edits that land between two frames.
   */
  private insertionChanges: {
    readonly graph: SceneGraphLike;
    readonly reader: SceneChangeReader;
    readonly ids: Set<string>;
  } | null = null;
  /**
   * Boxes of landings still staged, derived over the frames before their
   * reveal so it inserts them instead of deriving them. Owner: this system;
   * one entry per landing in flight; a change to a member that can move a box
   * (`sameBoxInputs`) re-derives that member's subtree, one to what places its
   * roots drops the entry, as does the landing ending; a node staged under a
   * member later is appended; instances re-derive after a change inside a
   * component set.
   * Cleared with the scope on destroy.
   */
  private readonly preparedLandings = this.cacheScope.map<
    number,
    PreparedLanding
  >();
  private readonly landingPreparer: LandingPreparer = {
    prepare: (landingId, roots, members, deadline) =>
      this.prepareLanding(landingId, roots, members, deadline),
    noteChanges: (ids) => {
      if (this.preparedLandings.size === 0) return;
      const graph = this.context.state.getGraph();
      const settled = settledSceneGraph(graph, this.context.localScene);
      for (const [landingId, prepared] of this.preparedLandings)
        if (!keepPreparedLanding(prepared, ids, graph, settled))
          this.preparedLandings.delete(landingId);
    },
    release: (landingId) => this.preparedLandings.delete(landingId),
  };
  /**
   * What the indexes were last fully built from. Owner: this system, capacity
   * 1 (plus the overlay ids held at that build). A whole-scene resync over the
   * SAME graph at the SAME version, page and component index (the frame every
   * engine runs right after `init`, or a resync no edit preceded) can only
   * differ from that build where derived geometry settles a node differently,
   * so it re-derives only those subtrees instead of every box on the page.
   * Revoked by any frame with node changes it does not rebuild from, any
   * component index change, and destroy; replaced by every full build.
   */
  private readonly fullBuild = this.cacheScope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
    readonly pageId: string;
    readonly components: ComponentIndexReader;
    readonly textResourceVersion: object | null;
    /** Ids an overlay overrode when the boxes were derived. */
    readonly overlayIds: ReadonlySet<string>;
  } | null>(null);

  init(context: SharedEngineContext): void {
    this.context = context;
    // Initial full rebuild so the index is populated before the first query.
    const graph = context.state.getGraph();
    const pageId = context.state.getActivePageId();
    const components = context.state.getComponentIndex();
    const notStaged = this.notStaged();
    const bounds = instanceAwareNodeBounds(
      {
        pageId,
        graph,
        components,
        projectLayoutNode: createInstanceLayoutNodeProjector(
          context.getTextLayoutMetricsProvider?.(),
          MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
        ),
        memo: context.instanceTrees?.pass(),
      },
      (id, node) => getNodeRotatedVisualBounds(graph, node ?? id),
    );
    readStillInstances(context.instanceTrees, () =>
      reconcileSpatialIndex(
        graph,
        context.spatialIndex,
        new Set([ALL_SENTINEL]),
        bounds,
        notStaged,
      ),
    );
    reconcileInsertionIndex(
      graph,
      context.insertionIndex,
      new Set([ALL_SENTINEL]),
      undefined,
      notStaged,
    );
    context.insertionIndexChanges = () => this.insertionChangesSinceStamp();
    this.stampInsertionIndex(graph);
    // A staged landing is not pointable; it joins the indexes when revealed.
    const unsubscribeRevealed =
      context.staging?.onRevealed((rootIds) => this.indexRevealed(rootIds)) ??
      (() => {});
    // Searches hide departing members now. Reconciliation removes their boxes
    // as the writer deletes each chunk, or omits them from a full rebuild.
    const departing = () => context.staging?.departureFilter;
    context.spatialIndex.hideFromSearch(departing);
    context.insertionIndex.hideFromSearch(departing);
    const unsubscribeDeparted =
      context.staging?.onDeparted?.(() => {
        this.fullBuild.current = null;
      }) ?? (() => {});
    // Survivors are pointable again at once, not a frame later.
    const unsubscribeDepartureEnded =
      context.staging?.onDepartureEnded?.((ids) => this.indexShown(ids)) ??
      (() => {});
    const unsubscribePreparer =
      context.staging?.addPreparer(this.landingPreparer) ?? (() => {});
    this.unsubscribeStaging = () => {
      unsubscribeRevealed();
      unsubscribeDeparted();
      unsubscribeDepartureEnded();
      unsubscribePreparer();
    };
    if (isComponentIndexChangeSource(components)) {
      // Built from the committed graph alone: no overlay box is in it.
      this.recordFullBuild(graph, pageId, components, new Set());
      this.unsubscribeComponents = components.subscribeComponentIndex(
        (change) => {
          if (repaintsOnlyFills(change)) return;
          // An instance's box can move with a source elsewhere; the next
          // resync cannot rely on the last build.
          this.fullBuild.current = null;
          const consumers = componentSourceConsumers(
            {
              pageId: context.state.getActivePageId(),
              graph: context.state.getGraph(),
              components,
            },
            change,
          );
          for (const id of consumers) context.dirtyTracker.markNode(id);
          if (consumers.size > 0) context.requestRender();
        },
      );
    }
  }

  update(dirty?: DirtyFlags): void {
    if (!dirty) return;
    const graph = this.context.state.getGraph();
    const pageId = this.context.state.getActivePageId();
    const components = this.context.state.getComponentIndex();
    const fold =
      dirty.nodes.size === 0
        ? null
        : beginCanonicalSelectionSpatialFold(
            this.context,
            graph,
            pageId,
            components,
          );
    // Runs after Scene Geometry, which refeeds the ids it derived this frame.
    const settled = settledSceneGraph(graph, this.context.localScene);
    const notStaged = this.notStaged();
    // A visible ancestor can move without making its off-canvas descendants
    // part of this frame's index work.
    const staged = holdsStaged(this.context.staging)
      ? (id: string) => !notStaged(id)
      : undefined;
    const resync = dirty.nodes.has(ALL_SENTINEL);
    for (const prepared of this.preparedLandings.values())
      followSettledMembers(
        prepared,
        resync ? prepared.order : dirty.nodes,
        graph,
        settled,
      );
    const previous = this.fullBuild.current;
    // A whole-scene resync no edit preceded since the last full build. The
    // selection fold wants every selected box derived: it takes the full path.
    const fresh =
      resync &&
      fold === null &&
      previous !== null &&
      previous.graph === graph &&
      previous.version === graph.getVersion() &&
      previous.pageId === pageId &&
      previous.components === components &&
      previous.textResourceVersion === this.textResourceVersion();
    if (dirty.nodes.size > 0) this.fullBuild.current = null;
    const textProjection = createInstanceTextLayoutProjection(
      this.context.getTextLayoutMetricsProvider?.(),
      resync
        ? MAX_TEXT_MEASUREMENT_BYTES_PER_PASS
        : MAX_SYNC_TEXT_MEASUREMENT_BYTES,
    );
    try {
      const bounds = instanceAwareNodeBounds(
        {
          pageId,
          graph: settled,
          components,
          projectLayoutNode: textProjection?.project,
          memo: this.context.instanceTrees?.pass(),
        },
        (id, node) =>
          getNodeRotatedVisualBounds(settled, node ?? id, fold?.geometry),
      );
      if (fresh) {
        // Settled boxes differ from the build's only where an overlay
        // overrides a node now or did then; dirty ids join them.
        const overlayIds = this.overlayIds();
        const stale = new Set<string>(previous.overlayIds);
        for (const id of overlayIds) stale.add(id);
        for (const id of dirty.nodes) if (id !== ALL_SENTINEL) stale.add(id);
        readStillInstances(this.context.instanceTrees, () =>
          reconcileFreshIndex(
            settled,
            this.context.spatialIndex,
            expandComponentGeometryDirtyIds(graph, pageId, components, stale),
            bounds,
            notStaged,
            staged,
          ),
        );
        reconcileFreshIndex(
          settled,
          this.context.insertionIndex,
          stale,
          (id) => insertionIndexBounds(settled, id),
          (id) => notStaged(id) && canBeInsertionTarget(settled, id),
          staged,
        );
        this.recordFullBuild(graph, pageId, components, overlayIds);
      } else {
        const moved = idsWithMovedBoxes(dirty);
        readStillInstances(this.context.instanceTrees, () =>
          reconcileSpatialIndex(
            settled,
            this.context.spatialIndex,
            expandComponentGeometryDirtyIds(graph, pageId, components, moved),
            bounds,
            notStaged,
            dirty.nodeTouches,
            staged,
          ),
        );
        reconcileInsertionIndex(
          settled,
          this.context.insertionIndex,
          moved,
          dirty.nodeTouches,
          notStaged,
          staged,
        );
        if (resync && isComponentIndexChangeSource(components))
          this.recordFullBuild(graph, pageId, components, this.overlayIds());
      }
      this.stampInsertionIndex(graph);
      fold?.finish();
      // A hot update keeps the interactive admission ceiling. Revisit roots
      // whose text did not fit rather than leaving their broad-phase boxes stale.
      for (const id of textProjection?.deferredInstanceIds ?? [])
        this.context.dirtyTracker.markNode(id);
      if (textProjection?.deferredInstanceIds.size)
        this.context.requestRender();
    } finally {
      fold?.abort();
    }
  }

  private notStaged(): (id: string) => boolean {
    const staging = this.context.staging;
    return staging ? (id) => !staging.isStaged(id) : () => true;
  }

  /** The boxes reveal will insert, derived in deadline-bounded steps. */
  private prepareLanding(
    landingId: number,
    roots: readonly string[],
    members: ReadonlySet<string>,
    deadline: number,
  ): boolean {
    const graph = this.context.state.getGraph();
    let prepared = this.preparedLandings.get(landingId);
    if (prepared === undefined) {
      const order: string[] = [];
      const instances = new Set<string>();
      const stack = [...roots].reverse();
      while (stack.length > 0) {
        const id = stack.pop()!;
        const node = graph.getNode(id);
        if (!members.has(id) || node === undefined) continue;
        order.push(id);
        if (node.components.instance !== undefined) instances.add(id);
        const children = graph.getChildIds(id);
        for (let i = children.length - 1; i >= 0; i -= 1)
          stack.push(children[i]!);
      }
      const anchors = new Map<string, BaseNode | undefined>();
      for (const root of roots) {
        let parentId = graph.getNode(root)?.parentId ?? null;
        while (parentId !== null && !anchors.has(parentId)) {
          const parent = graph.getNode(parentId);
          anchors.set(parentId, parent ?? NO_ANCHOR);
          parentId = parent?.parentId ?? null;
        }
      }
      prepared = {
        roots,
        members,
        instanceTrees: this.context.instanceTrees?.pass(),
        order,
        ordered: new Set(order),
        cursor: 0,
        bounds: new Map(),
        insertion: new Map(),
        reads: new Map(),
        anchors,
        placement: rootPlacement(
          roots,
          settledSceneGraph(graph, this.context.localScene),
        ),
        instances,
        stale: new Set(),
      };
      this.preparedLandings.set(landingId, prepared);
    }
    if (prepared.cursor >= prepared.order.length && prepared.stale.size === 0)
      return true;
    const { settled, bounds } = this.revealBounds(
      graph,
      prepared.instanceTrees,
    );
    let checks = 0;
    const derive = (id: string): void => {
      prepared.reads.set(id, settled.getNode(id));
      prepared.bounds.set(id, bounds(id));
      prepared.insertion.set(
        id,
        canBeInsertionTarget(settled, id)
          ? insertionIndexBounds(settled, id)
          : null,
      );
    };
    return readStillInstances(this.context.instanceTrees, () => {
      for (const id of [...prepared.stale]) {
        if ((++checks & 15) === 0 && performance.now() >= deadline)
          return false;
        prepared.stale.delete(id);
        derive(id);
      }
      while (prepared.cursor < prepared.order.length) {
        if ((++checks & 15) === 0 && performance.now() >= deadline)
          return false;
        derive(prepared.order[prepared.cursor++]!);
      }
      return true;
    });
  }

  /** The box derivations `indexRevealed` uses, over the current scene. */
  private revealBounds(graph: SceneGraphLike, memo: RendererSceneRead['memo']) {
    const settled = settledSceneGraph(graph, this.context.localScene);
    const textProjection = createInstanceTextLayoutProjection(
      this.context.getTextLayoutMetricsProvider?.(),
      MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
    );
    const bounds = instanceAwareNodeBounds(
      {
        pageId: this.context.state.getActivePageId(),
        graph: settled,
        components: this.context.state.getComponentIndex(),
        projectLayoutNode: textProjection?.project,
        memo,
      },
      (id, node) => getNodeRotatedVisualBounds(settled, node ?? id),
    );
    return { settled, bounds };
  }

  /** A prepared landing whose boxes all stand: inserted one by one. */
  private insertPrepared(rootIds: readonly string[]): boolean {
    const graph = this.context.state.getGraph();
    const settled = settledSceneGraph(graph, this.context.localScene);
    for (const [landingId, prepared] of this.preparedLandings) {
      if (!rootIds.every((id) => prepared.roots.includes(id))) continue;
      this.preparedLandings.delete(landingId);
      if (
        prepared.cursor < prepared.order.length ||
        prepared.stale.size > 0 ||
        [...prepared.anchors].some(
          ([id, node]) => !sameBoxInputs(node, graph.getNode(id)),
        ) ||
        // Geometry moved what holds the landing without a committed change.
        [...rootPlacement(prepared.roots, settled)].some(([id, now]) => {
          const before = prepared.placement.get(id);
          return before === undefined || !sameFields(before, now);
        })
      )
        return false;
      const boxes: [string, Bounds][] = [];
      const targets: [string, Bounds][] = [];
      // What a departure took off the canvas since stays out, as in `update`.
      const notStaged = this.notStaged();
      for (const id of prepared.order) {
        if (graph.getNode(id) === undefined || !notStaged(id)) continue;
        boxes.push([id, prepared.bounds.get(id)!]);
        const insertion = prepared.insertion.get(id) ?? null;
        if (insertion === null) this.context.insertionIndex.remove(id);
        else targets.push([id, insertion]);
      }
      this.context.spatialIndex.insertMany(boxes);
      this.context.insertionIndex.insertMany(targets);
      return true;
    }
    return false;
  }

  /** A landing just revealed: its subtrees join both indexes now. */
  private indexRevealed(rootIds: readonly string[]): void {
    if (this.insertPrepared(rootIds)) {
      this.fullBuild.current = null;
      return;
    }
    this.indexShown(rootIds);
  }

  /** Subtrees back on the canvas join both indexes now. */
  private indexShown(rootIds: readonly string[]): void {
    const graph = this.context.state.getGraph();
    const pageId = this.context.state.getActivePageId();
    const components = this.context.state.getComponentIndex();
    const settled = settledSceneGraph(graph, this.context.localScene);
    const notStaged = this.notStaged();
    const staged = holdsStaged(this.context.staging)
      ? (id: string) => !notStaged(id)
      : undefined;
    const textProjection = createInstanceTextLayoutProjection(
      this.context.getTextLayoutMetricsProvider?.(),
      MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
    );
    const bounds = instanceAwareNodeBounds(
      {
        pageId,
        graph: settled,
        components,
        projectLayoutNode: textProjection?.project,
        memo: this.context.instanceTrees?.pass(),
      },
      (id, node) => getNodeRotatedVisualBounds(settled, node ?? id),
    );
    const roots = new Set(rootIds.filter((id) => graph.getNode(id)));
    this.fullBuild.current = null;
    readStillInstances(this.context.instanceTrees, () =>
      reconcileFreshIndex(
        settled,
        this.context.spatialIndex,
        roots,
        bounds,
        notStaged,
        staged,
      ),
    );
    reconcileFreshIndex(
      settled,
      this.context.insertionIndex,
      roots,
      (id) => insertionIndexBounds(settled, id),
      (id) => notStaged(id) && canBeInsertionTarget(settled, id),
      staged,
    );
  }

  /** Every id an overlay overrides: a superset of what derived geometry settles. */
  private overlayIds(): ReadonlySet<string> {
    return new Set(this.context.localScene?.overriddenIds() ?? []);
  }

  private textResourceVersion(): object | null {
    const provider = this.context.getTextLayoutMetricsProvider?.();
    return provider ? textMetricsResourceVersion(provider) : null;
  }

  private recordFullBuild(
    graph: SceneGraphLike,
    pageId: string,
    components: ComponentIndexReader,
    overlayIds: ReadonlySet<string>,
  ): void {
    if (this.cacheScope.disposed) return;
    this.fullBuild.current = {
      graph,
      version: graph.getVersion(),
      pageId,
      components,
      textResourceVersion: this.textResourceVersion(),
      overlayIds,
    };
  }

  destroy(): void {
    this.unsubscribeComponents();
    this.unsubscribeComponents = () => {};
    this.unsubscribeStaging();
    this.unsubscribeStaging = () => {};
    this.cacheScope.dispose();
    this.context?.spatialIndex.clear();
    this.context?.insertionIndex.clear();
    this.context.insertionIndexGraph = null;
    this.context.insertionIndexVersion = -1;
    this.context.insertionIndexChanges = undefined;
    this.insertionChanges?.reader.dispose();
    this.insertionChanges = null;
  }

  /** The insertion index now answers for `graph` as it stands. */
  private stampInsertionIndex(graph: SceneGraphLike): void {
    const changes = this.insertionChanges;
    if (changes?.graph === graph) {
      // Everything up to now is in the index; drop its delivery unread.
      changes.reader.read();
      changes.ids.clear();
    } else {
      changes?.reader.dispose();
      const reader = graph.createChangeReader?.();
      this.insertionChanges = reader ? { graph, reader, ids: new Set() } : null;
    }
    this.context.insertionIndexGraph = graph;
    this.context.insertionIndexVersion = graph.getVersion();
  }

  private insertionChangesSinceStamp(): ReadonlySet<string> | null {
    const changes = this.insertionChanges;
    if (!changes || changes.graph !== this.context.insertionIndexGraph)
      return null;
    for (const id of changes.reader.read().keys()) changes.ids.add(id);
    // Past this many, visiting each changed subtree costs what a full walk does.
    return changes.ids.size > MAX_INSERTION_INDEX_CHANGES ? null : changes.ids;
  }
}
