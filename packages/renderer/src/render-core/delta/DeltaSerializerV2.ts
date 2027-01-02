import {
  visitSceneHierarchy,
  isComponentSourcePlacementChange,
  isComponentIndexChangeSource,
  type ComponentIndexChange,
  type ComponentNodeAddress,
  type LocalScene,
  type ResolvedComponentSet,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  getExportConfig,
  hasTextFillOverrides,
  type BaseNode,
} from '@repo/engine/nodes';
import type { Fill } from '@repo/paint';
import { getNodeRotatedVisualBounds, type Bounds } from '@repo/engine/geometry';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import { regionExportRoots } from './exportResourceScope';
import {
  committedHierarchy,
  componentSourceConsumers,
  owningComponentSetIds,
  type ComponentSourceHierarchy,
} from '../../systems/sceneGeometry/componentSourceConsumers';
import { repaintsOnlyFills, touchesOnlyFills } from '../../core/nodeTouches';
import { autoLayoutPaintOrder } from '@repo/engine/layout';
import {
  OPS,
  HEADER_FLAGS,
  HEADER_OFFSETS,
  HEADER_SIZE,
} from '../generated/deltaLayoutV2';
import {
  mergedEntries,
  orderedEffectiveChildEntries,
} from '../preview/mergeLocalScene';
import {
  DeferredSceneUnits,
  SCENE_STREAM_NODES_PER_FRAME,
  type SceneStreamFocus,
  type TakenSceneUnit,
} from './sceneStream';
import {
  DeltaWireRegistry,
  appendTo,
  arraysEqual,
  preserveReceiverRootOrder,
} from './deltaWireRegistry';
import { DeltaArrivals } from './DeltaArrivals';
import type { StagedArrivalWire } from '../../core/arrivalStaging/ArrivalStaging';
import type { WireFontIds } from './wireFontIds';
import type { WireProgramIds } from './wireProgramIds';
import type { ProgramDefinitionLookup } from '../../types';
import { isSerializable } from './nodeWireIdentity';
import { resolveInstanceWireDependency } from './nodeWireIdentity';
import {
  appendDefinitionRemovals,
  encodeRecords,
  type EncodeContext,
  type RecordV2,
} from './encodeDeltaBuffer';
import { ForeignVariantUsers } from './foreignVariantUsers';
import type { InstanceSwapTarget } from './componentWireResolution';
import {
  overlayActive,
  serializeOverlayIncremental,
  snapshotOverlayEmit,
  type OverlayEmitState,
} from './serializeOverlayDelta';
import {
  createCacheScope,
  devTrace,
  devTraceId,
  devTraceObjectId,
} from '@repo/shared';
import type { InstanceOverrideResolutionContext } from './instanceOverrideWire';
export type { InstanceOverrideResolutionContext } from './instanceOverrideWire';
import { coreBlendMode } from './coreBlendWire';
import type { AssetRegistry } from '../channels/assetRegistry';
import type { TextLayoutMetricsProvider } from '../../text-metrics/types';
import {
  textNodeIdsUsingFont,
  textNodeUsesFont,
  type ReadyFont,
} from '../../shapes/text/fontReadyInvalidation';
export { CONTAINER_WIRE_KINDS, coreBlendMode } from './coreBlendWire';

/** Bulk delta replaces the host's scene and numeric IDs. */
export function isBulkSceneDelta(buffer: ArrayBuffer): boolean {
  return (
    buffer.byteLength >= HEADER_SIZE &&
    (new DataView(buffer).getUint16(HEADER_OFFSETS.flags, true) &
      HEADER_FLAGS.BULK) !==
      0
  );
}

/** The program definitions a serializer encodes usages against. */
export interface SerializerPrograms {
  readonly definitions: ProgramDefinitionLookup;
  /** The binding's numbering; omitted, the serializer numbers privately. */
  readonly ids?: WireProgramIds;
  /**
   * Told, after a definition arrives, changes or goes, which emitted nodes use
   * it and so owe a re-encode. The owner marks them dirty, so the next
   * incremental includes them.
   */
  readonly onDefinitionsChange?: (nodeIds: readonly string[]) => void;
}

/** Call-local membership accompanies ordered dependency DFS. The array remains
 * authoritative: reconciliation/removal can replace it during nested visits. */
type DependencySiblingMembership = Map<
  string | null,
  { order: string[] | undefined; members: Set<string> }
>;

interface InstalledDependency {
  readonly source: ResolvedComponentSet;
  readonly rootWireId: number;
  readonly nodeIds: ReadonlySet<string>;
  readonly variants: ReadonlySet<number>;
  readonly consumerIds: Set<string>;
}

/** What a definition sent again leaves to do once the whole batch is known. */
interface RefreshedDefinition {
  /** The layers it held before and holds no longer. */
  readonly previousIds: readonly string[];
  readonly childLists: ReadonlyMap<string, readonly string[]>;
}

function dependencyKey(pageId: string, setId: string): string {
  return `${pageId}:${setId}`;
}

function belongsToDependency(
  source: ResolvedComponentSet,
  knownNodeIds: ReadonlySet<string>,
  nodeId: string,
): boolean {
  if (knownNodeIds.has(nodeId)) return true;
  const visited = new Set<string>();
  let node = source.scene.getNode(nodeId);
  while (node?.parentId !== null && node?.parentId !== undefined) {
    if (visited.has(node.id)) return false;
    visited.add(node.id);
    if (node.parentId === source.address.nodeId) return true;
    node = source.scene.getNode(node.parentId);
  }
  return node?.id === source.address.nodeId;
}

/** Exact canonical changes against an acknowledged, quiescent receiver baseline. */
export interface CommittedPositionChanges {
  readonly nodes: ReadonlySet<string>;
  readonly nodeTouches: ReadonlyMap<
    string,
    ReadonlySet<keyof BaseNode['components']>
  >;
  readonly transformPositionOnly?: ReadonlyMap<string, boolean>;
  readonly tokens?: boolean;
}

const EMPTY_REVEAL: ReadonlySet<string> = new Set();

function paintsWithoutResources({ paint }: Fill): boolean {
  return paint.type !== 'image' && paint.type !== 'program';
}

/** `ids` less those of `taken`; the same set when it holds none. */
function without(
  ids: ReadonlySet<string>,
  taken: ReadonlyMap<string, unknown>,
): ReadonlySet<string> {
  if (taken.size === 0) return ids;
  const rest = new Set<string>();
  for (const id of ids) if (!taken.has(id)) rest.add(id);
  return rest;
}

/**
 * The TypeScript writer for the render-core v2 delta boundary.
 *
 * Reads the MERGED scene (the committed {@link SceneGraph} with the
 * {@link LocalScene} overlay applied (ghosts, hides, overrides, reparents,
 * reorders)) and produces compact binary delta `ArrayBuffer`s the Rust render
 * core applies to its scene mirror. Wire scope: every node type, with
 * multi-paint fills/strokes, effects, points, paths, image asset references,
 * and text docs (paragraphs + spans + a trailing UTF-8 blob) as
 * variable-length sections after the fixed schema-generated CORE block.
 *
 * Four ops: UPSERT (CORE + sections), POSITION (interned id + XY), REMOVE
 * (interned id), REORDER (parent +
 * FULL ordered child list: emitted whenever the graph's child order diverges
 * from the order the Rust mirror would predictably hold, see
 * `reconcileChildOrder`).
 *
 * OVERLAY CONTRACT: bulk iterates `mergedEntries(localScene)` and serializes
 * each entry under its EFFECTIVE parent (`entry.parentId`, never
 * `node.parentId`: a reparented real node keeps its committed `parentId`
 * field). While an overlay is ACTIVE, `serializeIncremental()` emits an
 * O(overlay) diff (task 9b.1), only the changed overlay entries + the normal
 * committed-graph dirty-pull, NEVER a per-frame re-bulk of the untouched
 * committed scene (see `serializeOverlayIncremental`). When the overlay is
 * pass-through (disabled or empty), the plain committed-graph dirty-pull runs.
 *
 * FORWARD-PARENT-REFERENCE CONTRACT: incremental UPSERTs may reference a
 * parent id BEFORE that parent's own UPSERT in the same buffer (only bulk is
 * guaranteed parents-first), so non-bulk readers must tolerate forward
 * references; the Rust mirror already does.
 *
 * The wire mechanics are split into siblings: the id space + intern helpers
 * live in `deltaWireRegistry.ts`, per-node section collection in
 * `collectNodeSections.ts`, the two-pass buffer writer in `encodeDeltaBuffer.ts`,
 * and the O(overlay) diff path in `serializeOverlayDelta.ts`. This class is the
 * thin composition shell that owns the cross-frame state and dispatches.
 */
export class DeltaSerializerV2 {
  // The binding supplies precise changes only after current receiver publication.
  // Standalone callers omit this argument and emit complete UPSERT records.
  private positionWitness: CommittedPositionChanges | undefined;
  private positionAdmitted(node: BaseNode): boolean {
    const hint = this.positionWitness;
    const touched = hint?.nodeTouches.get(node.id);
    return (
      hint !== undefined &&
      !hint.tokens &&
      !hint.nodes.has('__all__') &&
      hint.nodes.has(node.id) &&
      touched?.size === 1 &&
      touched.has('transform') &&
      hint.transformPositionOnly?.get(node.id) === true &&
      node.parentId === null &&
      node.components.instance === undefined &&
      node.components.children?.flexLayout === undefined &&
      this.registry.isEmitted(node.id) &&
      this.registry.parentOf.get(node.id) === null &&
      !this.revealing.has(node.id) &&
      !this.overlayWasActive &&
      !overlayActive(this.localScene)
    );
  }

  private readonly debugId = devTraceId('delta-serializer');
  private readonly cacheScope = createCacheScope();
  private readonly graph: SceneGraph;
  private readonly localScene: LocalScene;
  private readonly getTextLayoutMetrics?: () => TextLayoutMetricsProvider | null;
  private readonly maxInstanceTextMeasurementBytes?: number;
  private readonly instanceResolution:
    InstanceOverrideResolutionContext | undefined;

  /** Exact last emitted text revision and geometry/content fingerprint parts.
   * POSITION preserves the content part; live readback still validates both. */
  private readonly textLayoutIdentity = this.cacheScope.map<
    string,
    {
      readonly revision: number;
      readonly geometry: string;
      readonly payload: string;
    }
  >();

  /** The wire id space + structure mirror (intern tables + child-order mirror). */
  private readonly registry: DeltaWireRegistry;

  /** Current ids of nodes that own component-property definitions. Remembered
   * across incrementals so definition removal is detectable without an O(N)
   * scan on every ordinary node edit. */
  private readonly componentDefOwnerIds = this.cacheScope.set<string>();
  /** Page-qualified source subtrees installed outside the active scene. */
  private readonly installedDependencies = this.cacheScope.map<
    string,
    InstalledDependency
  >();
  /** Latest direct source of each emitted active-page instance (including ghosts).
   * A removed source can keep its qualification while the instance still names it. */
  private readonly consumerSources = this.cacheScope.map<string, string>();
  private readonly foreignVariantUsers = new ForeignVariantUsers();
  private readonly invalidatedDependencies = this.cacheScope.set<string>();
  /** Same-page instances whose effective occurrence changed through a source. */
  private readonly invalidatedLocalConsumers = this.cacheScope.set<string>();
  /** Exact overlay ids dirtied since the last successful wire frame. */
  private readonly invalidatedOverlayIds = this.cacheScope.set<string>();
  /** Those of `invalidatedOverlayIds` whose every change was a repaint. */
  private readonly repaintedOverlayIds = this.cacheScope.set<string>();
  /** Active-scene consumers whose exact foreign source has disappeared. */
  private readonly blockedConsumerIds = this.cacheScope.set<string>();
  /** A failed encode may have mutated the prospective registry without
   * publishing bytes. The next successful call must therefore reseed the
   * native mirror with a BULK rather than continue that discarded delta. */
  private needsBulkReseed = false;
  private disposed = false;

  /**
   * Instances whose occurrence text a previous batch deferred (its per-batch
   * measurement budget ran out). They went out with source boxes and are owed
   * a re-encode: the next incremental includes them, and the graph binding
   * wakes the loop for them. Empty once every occurrence has been measured.
   */
  private deferredInstanceText: ReadonlySet<string> = new Set();
  /**
   * What the batches sent for nothing but owed text have done so far: the
   * ledger keys they measured and the instances they no longer owe.
   */
  private instanceTextProgress: ReadonlySet<string> = new Set();
  /** Collects what the current batch defers and what it measures meanwhile;
   * `null` outside a serialize call. */
  private collectingDeferred: {
    readonly ids: Set<string>;
    readonly measured: Set<string>;
  } | null = null;

  /**
   * The set of overlay-affected ids the LAST active-overlay frame emitted, with
   * what it emitted (effective parent + a content key of the serialized node).
   * The incremental overlay diff compares the CURRENT overlay-affected set
   * against this to decide what changed (UPSERT), vanished (REMOVE / restore to
   * committed), or stayed identical (skip). Empty while the overlay is
   * pass-through. See `serializeOverlayIncremental`.
   */
  private overlayPrev = new Map<string, OverlayEmitState>();
  /**
   * Whether `overlayPrev` is exact for the current LocalScene up to the ids
   * collected since it was taken, so the next diff can carry it forward. A
   * rebind swaps the scene every effective node merges with.
   */
  private overlayPrevCarriable = false;
  /** Canonical source revision represented by the last overlay wire snapshot. */
  private overlaySourceVersion: number | null = null;
  /** The graph's revision at the last push of any kind. */
  private pushedGraphVersion: number | null = null;

  /**
   * Whether the previous `serialize*` saw an ACTIVE overlay. Drives the
   * activate (pass-through → active) and clear (active → pass-through)
   * transitions: a bulk resets it to false; an active-overlay incremental sets
   * it true. When it's true and the overlay just went pass-through, the diff
   * still runs once to emit the "return to committed" delta.
   */
  private overlayWasActive = false;

  /** Where the canvas looks, for streaming a large page in (see `sceneStream.ts`). */
  private sceneStreamFocus: SceneStreamFocus | null = null;
  private sceneStreamNodesPerFrame = SCENE_STREAM_NODES_PER_FRAME;
  /** Parts of the page the last bulk left for later frames; empty once the mirror is complete. */
  private readonly deferredUnits = new DeferredSceneUnits();
  /** Large arrivals held off-screen (see `core/arrivalStaging`). */
  private stagedArrivals: StagedArrivalWire | null = null;
  /** Ids this push shows only because their landing revealed. */
  private revealOnly: ReadonlySet<string> = EMPTY_REVEAL;
  /** Everything this push reveals: sent as UPSERT, since POSITION keeps the staged VISIBLE=false. */
  private revealing: ReadonlySet<string> = EMPTY_REVEAL;

  /** Unsubscribe handle for the LocalScene subscription (see `dispose`). */
  private readonly unsubscribeOverlay: () => void;
  private readonly unsubscribeComponents: () => void;
  private readonly unsubscribePrograms: () => void;

  /**
   * `graph` is still required alongside the overlay: the dirty-pull drain and
   * the incremental diff read the committed scene directly (a `LocalScene`
   * doesn't expose its mainScene).
   */
  constructor(
    graph: SceneGraph,
    localScene: LocalScene,
    instanceResolution?: InstanceOverrideResolutionContext,
    /** A source another page owns changed; `consumerIds`, when given, are the
     * active-page instances it reaches, and nothing else needs a resync. */
    onForeignSourceChange?: (consumerIds?: readonly string[]) => void,
    assets?: AssetRegistry,
    getTextLayoutMetrics?: () => TextLayoutMetricsProvider | null,
    maxInstanceTextMeasurementBytes?: number,
    fonts?: WireFontIds,
    programs?: SerializerPrograms,
    /** This page's instances whose component source changed, re-encoded by the
     * next incremental; absent, such a change falls back to `onForeignSourceChange`. */
    onLocalConsumersChange?: (nodeIds: readonly string[]) => void,
  ) {
    this.graph = graph;
    this.localScene = localScene;
    this.getTextLayoutMetrics = getTextLayoutMetrics;
    this.maxInstanceTextMeasurementBytes = maxInstanceTextMeasurementBytes;
    this.instanceResolution = instanceResolution;
    this.registry = new DeltaWireRegistry(
      (nodeId) => {
        // A recursive REMOVE retires descendants without necessarily surfacing
        // each one through the graph dirty pull. Their next interned wire ids
        // start at layout revision 1, so their serializer identities must too.
        this.textLayoutIdentity.delete(nodeId);
        this.forgetForeignConsumer(nodeId);
        this.foreignVariantUsers.forget(nodeId);
      },
      assets,
      fonts,
      programs?.definitions,
      programs?.ids,
    );
    this.cacheScope.own(() => {
      this.foreignVariantUsers.dispose();
      this.registry.dispose();
      this.overlayPrev.clear();
      this.overlayPrevCarriable = false;
      this.overlaySourceVersion = null;
      this.pushedGraphVersion = null;
      this.needsBulkReseed = false;
      this.overlayWasActive = false;
      this.deferredUnits.clear();
    });
    // Exact changed ids carry the overlay snapshot forward (only they are
    // re-keyed) and drive component-source invalidation; they include nodes
    // reparented out of a set. `dispose()` releases the subscription; see
    // its page-switch leak contract.
    this.unsubscribeOverlay = localScene.subscribe((change) => {
      for (const id of change.affectedIds) {
        if (!touchesOnlyFills(change.touched?.get(id)))
          this.repaintedOverlayIds.delete(id);
        else if (!this.invalidatedOverlayIds.has(id))
          this.repaintedOverlayIds.add(id);
        this.invalidatedOverlayIds.add(id);
      }
      if (change.kind === 'rebind') this.overlayPrevCarriable = false;
      devTrace('delta-serializer.overlay-change', () => ({
        serializerId: this.debugId,
        revision: change.revision,
        kind: change.kind,
        affectedIds: change.affectedIds,
        overlaySize: localScene.size(),
      }));
    });
    const components = instanceResolution?.components;
    this.unsubscribeComponents =
      components !== undefined && isComponentIndexChangeSource(components)
        ? components.subscribeComponentIndex((change) => {
            const elsewhere: ComponentNodeAddress[] = [];
            const local = this.invalidateLocalConsumers(change, elsewhere);
            const foreign = this.invalidateComponentSources(change, elsewhere);
            if (foreign !== null)
              onForeignSourceChange?.([...new Set([...local, ...foreign])]);
            else if (local.length > 0) {
              if (onLocalConsumersChange) onLocalConsumersChange(local);
              else onForeignSourceChange?.(local);
            }
          })
        : () => {};
    this.unsubscribePrograms =
      programs !== undefined
        ? programs.definitions.subscribe((changedIds) => {
            if (this.disposed) return;
            const users = this.registry.programUserIds(changedIds);
            if (users.length === 0) return;
            const { active, foreign } = this.invalidateProgramUsers(users);
            if (foreign) onForeignSourceChange?.();
            if (active.length > 0) programs.onDefinitionsChange?.(active);
          })
        : () => {};
    devTrace('delta-serializer.created', () => ({
      serializerId: this.debugId,
      graph: devTraceObjectId(graph, 'graph'),
      localScene: devTraceObjectId(localScene, 'local-scene'),
    }));
  }

  /**
   * Release the LocalScene subscription. MUST be called when the serializer is
   * retired (e.g. a page switch constructs a new serializer for a new graph
   * against the SAME long-lived LocalScene, without this, the dead closure
   * pins the serializer + its old SceneGraph in the overlay's subscriber set).
   */
  dispose(): void {
    this.disposed = true;
    devTrace('delta-serializer.disposed', () => ({
      serializerId: this.debugId,
    }));
    this.unsubscribeOverlay();
    this.unsubscribeComponents();
    this.unsubscribePrograms();
    this.cacheScope.dispose();
  }

  /** Font ownership follows this bound Page and its installed wire dependencies. */
  usesFont(ready: ReadyFont): boolean {
    if (this.disposed) return false;
    if (this.fontConsumerNodeIds(ready).length > 0) return true;
    for (const key of this.liveFontDependencyKeys()) {
      const dependency = this.installedDependencies.get(key);
      if (!dependency) continue;
      for (const id of dependency.nodeIds) {
        const node = dependency.source.scene.getNode(id);
        if (node && textNodeUsesFont(node, ready)) return true;
      }
    }
    return false;
  }

  /** Installed definitions retain faces only while reachable from this live view. */
  private liveFontDependencyKeys(): ReadonlySet<string> {
    const keys = new Set<string>();
    const resolution = this.instanceResolution;
    if (!resolution) return keys;
    const pending: { node: BaseNode; pageId: string }[] = [];
    for (const { node } of mergedEntries(this.localScene))
      if (node.components.instance)
        pending.push({ node, pageId: resolution.pageId });
    while (pending.length) {
      const { node, pageId } = pending.pop()!;
      const dependency = resolveInstanceWireDependency(
        pageId,
        resolution.components,
        node,
      );
      if (!dependency) continue;
      const key = dependencyKey(
        dependency.source.address.pageId,
        dependency.source.address.nodeId,
      );
      if (keys.has(key)) continue;
      keys.add(key);
      const installed = this.installedDependencies.get(key);
      if (!installed) continue;
      for (const id of installed.nodeIds) {
        const child = installed.source.scene.getNode(id);
        if (child?.components.instance)
          pending.push({
            node: child,
            pageId: installed.source.address.pageId,
          });
      }
    }
    return keys;
  }

  /** Dirty only active-scene seeds; foreign definition ids belong to another Page. */
  fontConsumerNodeIds(ready: ReadyFont): string[] {
    return this.disposed
      ? []
      : textNodeIdsUsingFont(this.graph, ready, this.instanceResolution);
  }

  /**
   * Returns the interned u32 for a live node id, or `undefined` when the id
   * isn't interned (never seen, or retired by a REMOVE).
   */
  internedId(nodeId: string): number | undefined {
    return this.registry.internedId(nodeId);
  }

  /** The live node ids these wire ids stand for (`internedId` read backwards, on demand). */
  nodeIdsOf(wireIds: ReadonlySet<number>): ReadonlyMap<number, string> {
    return this.registry.nodeIdsOf(wireIds);
  }

  /**
   * Stream a large page in: a bulk emits the page roots near the view (from
   * `focus`) and leaves the rest to the following incremental frames,
   * `nodesPerFrame` nodes at a time. `null` (the default) emits every bulk
   * whole.
   */
  setSceneStreamFocus(
    focus: SceneStreamFocus | null,
    nodesPerFrame = SCENE_STREAM_NODES_PER_FRAME,
  ): void {
    this.sceneStreamFocus = focus;
    this.sceneStreamNodesPerFrame = nodesPerFrame;
  }

  /** Hold staged arrivals back: sent in slices under hidden roots, then revealed. */
  setStagedArrivals(staged: StagedArrivalWire | null): void {
    this.stagedArrivals = staged;
  }

  /** Whether a node holds a wire id (sent, or referenced by a sent record). */
  isInterned(nodeId: string): boolean {
    return this.registry.isInterned(nodeId);
  }

  /** Whether the mirror holds a node (staging asks what is on the wire). */
  isEmitted(nodeId: string): boolean {
    return this.registry.isEmitted(nodeId);
  }

  /** Whether page roots are still owed to the mirror (the loop must keep running). */
  hasDeferredScene(): boolean {
    return !this.disposed && this.deferredUnits.size > 0;
  }

  /**
   * Revision the live effective text payload is expected to have in render-core.
   * `null` means the current graph/preview payload has not been emitted yet.
   * Recomputing the fingerprint here closes the edit→serialize→render race:
   * nested Y.XmlFragment edits are rejected even before DirtyTracker drains them.
   */
  expectedTextLayoutRevision(nodeId: string): number | null {
    const emitted = this.textLayoutIdentity.get(nodeId);
    const current = this.localScene.getEffectiveNode(nodeId);
    if (emitted === undefined || current?.components.text === undefined)
      return null;
    return textLayoutFingerprint(current) ===
      '{"transform":' + emitted.geometry + emitted.payload
      ? emitted.revision
      : null;
  }

  /**
   * Resolve (assigning on first sight) the wire fontId for a `(family, weight,
   * italic)` tuple: the SAME id `fontIdFor` writes into every span of that
   * tuple. The serializer is the SOURCE OF TRUTH for the wire id, so the font
   * PUSH (`register_font`) must register the face's bytes under THIS id: the
   * Rust mirror resolves a span's face by the alias `{fontId}-{weight}-{style}`
   * (see `apply_delta_v2.rs::font_alias`), which `register_font` keys on too,
   * so a tuple's run renders as the registered face only when the push used the
   * id this method returns.
   *
   * Idempotent: the same tuple always returns the same id within a serializer
   * instance (the intern map is NOT reset by a bulk). Mirrors `internedId`'s
   * role for node ids: external code (the bootstrap font-push) drives this to
   * stay in lockstep with what the serializer writes on the wire.
   */
  resolveFontId(family: string, weight: number, italic: boolean): number {
    return this.registry.fontIdFor(family, weight, italic);
  }

  /**
   * Resolve the physical face id for a font binary while keeping the span's
   * logical family id unchanged. Canonical binaries reuse the family id;
   * unicode-subset binaries receive stable, distinct ids.
   */
  resolveFontFaceId(
    family: string,
    weight: number,
    italic: boolean,
    subsetTag?: string,
  ): number {
    return this.registry.fontFaceIdFor(family, weight, italic, subsetTag);
  }

  /**
   * Resolve (assigning on first sight) the wire assetId for an image `src`: the
   * SAME id `assetIdFor` writes into every image section of that src. The
   * serializer is the SOURCE OF TRUTH for the wire id, so the asset PUSH
   * (`register_asset`) must register the bytes under THIS id: the Rust mirror
   * resolves an image node's bitmap by `asset_id` (see `render/images.rs`), so a
   * node's image paints only when the push used the id this method returns.
   *
   * Idempotent: the same src always returns the same id within a serializer
   * instance (the intern map is NOT reset by a bulk). Mirrors `resolveFontId`'s
   * role for fonts: external code (the engine's asset-push) drives this to stay
   * in lockstep with what the serializer writes on the wire.
   */
  referencesAsset(src: string): boolean {
    return this.registry.referencesAsset(src);
  }

  async awaitReferencedAssets(
    ensureReady?: (src: string) => Promise<boolean>,
    nodeId?: string,
    region?: Bounds,
  ): Promise<boolean> {
    const node =
      nodeId === undefined
        ? undefined
        : this.localScene.getEffectiveNode(nodeId);
    const graph = effectiveSceneGraph(this.graph, this.localScene);
    const crop =
      region ??
      (node && getExportConfig(node).framing === 'document-region'
        ? getNodeRotatedVisualBounds(graph, node.id)
        : undefined);
    const nodeIds = crop
      ? new Set(
          regionExportRoots(graph, crop).flatMap((root) => [
            ...this.exportResourceNodes(root),
          ]),
        )
      : nodeId === undefined
        ? undefined
        : this.exportResourceNodes(nodeId);
    return this.registry.awaitReferencedAssets(ensureReady, nodeIds);
  }

  /** Follow the emitted subtree and selected instance sources in the same wire namespace. */
  private exportResourceNodes(nodeId: string): ReadonlySet<string> {
    const ids = new Set<string>();
    const pending: {
      id: string;
      pageId: string;
      scene: Pick<SceneGraph, 'getNode'>;
    }[] = [
      {
        id: nodeId,
        pageId: this.instanceResolution?.pageId ?? '',
        scene: this.graph,
      },
    ];
    while (pending.length > 0) {
      const { id, pageId, scene } = pending.pop()!;
      if (ids.has(id)) continue;
      ids.add(id);
      for (const child of this.registry.childOrder.get(id) ?? [])
        pending.push({ id: child, pageId, scene });
      const node =
        scene === this.graph
          ? this.localScene.getEffectiveNode(id)
          : scene.getNode(id);
      const resolution = this.instanceResolution;
      if (!node || !resolution) continue;
      const dependency = resolveInstanceWireDependency(
        pageId,
        resolution.components,
        node,
      );
      if (dependency)
        pending.push({
          id: dependency.variant.id,
          pageId: dependency.source.address.pageId,
          scene: dependency.source.scene,
        });
    }
    return ids;
  }

  resolveAssetId(src: string): number {
    return this.registry.assetIdFor(src);
  }

  /** Last wire-only layout box; undefined means the effective authored box was emitted. */
  projectedTransform(nodeId: string) {
    return this.registry.projectedTransform(nodeId);
  }

  /** The encode context threaded into the two-pass buffer writer. */
  private encodeCtx(): EncodeContext {
    return {
      registry: this.registry,
      graph: this.graph,
      coreBlendMode,
      effectiveScene: this.localScene,
      textLayoutMetrics: this.getTextLayoutMetrics?.(),
      ...(this.stagedArrivals
        ? {
            wireHidden: this.stagedArrivals.isWireHidden.bind(
              this.stagedArrivals,
            ),
          }
        : {}),
      maxInstanceTextMeasurementBytes: this.maxInstanceTextMeasurementBytes,
      // A reflowed node is re-sent only where the batch could have sent it:
      // nothing staged (it stays off the systems and arrives with its
      // landing) and nothing in a part of the page still streaming in.
      admitsReflow: (id) =>
        !this.stagedArrivals?.isStaged(id) &&
        (this.deferredUnits.size === 0 ||
          this.deferredUnits.unitOf(this.graph, id, (other) =>
            this.registry.isEmitted(other),
          ) === undefined),
      onDeferredInstanceText: (ids, chargedKeys) => {
        for (const id of ids) this.collectingDeferred?.ids.add(id);
        for (const key of chargedKeys)
          this.collectingDeferred?.measured.add(key);
      },
      recordVariantUsers: this.recordVariantUsers,
      foreignSwaps: (node, targets, records, refused) =>
        this.foreignSwaps(node, targets, records, refused),
      instanceResolution:
        this.instanceResolution === undefined
          ? undefined
          : {
              ...this.instanceResolution,
              blockedInstanceIds: this.blockedConsumerIds,
            },
    };
  }

  /**
   * Full MERGED-scene snapshot (committed graph + LocalScene overlay). Sets
   * the header BULK flag and RESETS the intern table + child-order mirror (a
   * bulk delta re-establishes the id space from scratch). Records are emitted
   * in `mergedEntries` order (DFS, parents before children, children in the
   * EFFECTIVE sibling order) and that order DEFINES the mirror's bulk
   * z-order, so no REORDER records are needed. Each record serializes under
   * `entry.parentId` (the effective parent), never `node.parentId`.
   */
  serializeBulk(): ArrayBuffer {
    const collected = { ids: new Set<string>(), measured: new Set<string>() };
    this.collectingDeferred = collected;
    try {
      const buffer = this.serializeBulkAttempt();
      this.needsBulkReseed = false;
      this.deferredInstanceText = collected.ids;
      this.instanceTextProgress = collected.measured;
      return buffer;
    } catch (error) {
      this.needsBulkReseed = true;
      throw error;
    } finally {
      this.collectingDeferred = null;
    }
  }

  /**
   * Instances still owed an occurrence-text re-encode (see
   * `deferredInstanceText`). The engine's graph binding marks them dirty after
   * each push so the loop wakes for them; a standalone caller keeps calling
   * `serializeIncremental()` until this is empty.
   */
  pendingInstanceTextIds(): readonly string[] {
    return [...this.deferredInstanceText].filter((id) =>
      this.localScene.getEffectiveNode(id),
    );
  }

  private serializeBulkAttempt(): ArrayBuffer {
    this.registry.resetIdSpace();
    this.componentDefOwnerIds.clear();
    this.installedDependencies.clear();
    this.consumerSources.clear();
    this.foreignVariantUsers.clear();
    this.invalidatedDependencies.clear();
    this.invalidatedLocalConsumers.clear();
    this.invalidatedOverlayIds.clear();
    this.repaintedOverlayIds.clear();
    // A bulk re-establishes the merged scene wholesale. Snapshot the overlay's
    // current contribution so the next incremental diffs against THIS bulk's
    // state (not a stale prior frame), and record whether the bulk emitted an
    // active overlay so the clear transition fires exactly once.
    this.overlayPrev = snapshotOverlayEmit(this.localScene);
    this.overlaySourceVersion = this.graph.getVersion();
    this.pushedGraphVersion = this.overlaySourceVersion;
    this.overlayPrevCarriable = true;
    this.overlayWasActive = overlayActive(this.localScene);

    // Every node type maps to a wire kind (text is kind 10 since phase 5), so
    // `mergedEntries` (parents-before-children, effective sibling order) is
    // emitted as-is. That order DEFINES the mirror's bulk z-order.
    const records: RecordV2[] = [];
    const roots = orderedEffectiveChildEntries(this.localScene, null);
    const emitted = this.planStreamedBulk(roots);
    const entries =
      emitted === null
        ? mergedEntries(this.localScene, roots)
        : this.streamedBulkEntries(roots, emitted);
    for (const { node, parentId } of entries) {
      this.emitForeignDependency(node, records);
      records.push({ op: OPS.UPSERT, node, parentId });
      this.registry.intern(node.id);
      this.registry.parentOf.set(node.id, parentId);
      appendTo(this.registry.childOrder, parentId, node.id);
      if (node.components.componentPropertyDefs !== undefined) {
        this.componentDefOwnerIds.add(node.id);
      }
    }

    // A bulk re-establishes everything; discard its complete stale journal.
    void this.graph.getRecentNodeChanges();

    const buffer = encodeRecords(records, HEADER_FLAGS.BULK, this.encodeCtx());
    this.textLayoutIdentity.clear();
    this.recordTextLayoutUpserts(records);
    devTrace('delta-serializer.bulk', () => ({
      serializerId: this.debugId,
      recordCount: records.length,
      nodeIds: records
        .filter(
          (record): record is Extract<RecordV2, { op: typeof OPS.UPSERT }> =>
            record.op === OPS.UPSERT,
        )
        .map((record) => record.node.id),
      overlayActive: this.overlayWasActive,
      byteLength: buffer.byteLength,
    }));
    return buffer;
  }

  /**
   * The page roots a bulk emits now, or `null` for all of them (see
   * `sceneStream.ts`): the roots whose subtrees meet the view, and every
   * component set with the way down to it. Only a committed scene is
   * streamed (with a preview overlay present the bulk stays whole) and only
   * a page larger than one streamed frame.
   */
  private planStreamedBulk(
    roots: readonly { readonly id: string }[],
  ): ReadonlyMap<string, boolean> | null {
    this.deferredUnits.clear();
    const focus = this.sceneStreamFocus;
    if (focus === null || !this.localScene.isEmpty()) return null;
    const nodes = this.graph.getAllNodes();
    if (nodes.size <= this.sceneStreamNodesPerFrame) return null;
    const near = focus();
    if (near === null) return null;
    this.deferredUnits.reset(roots.map(({ id }) => id));
    // Nothing is on the wire yet but what this bulk takes.
    const taken = new Map<string, boolean>();
    const onWire = (id: string) => taken.has(id);
    const unitsOf = (ids: Iterable<string>) => {
      const units = new Set<string>();
      for (const id of ids) {
        const unit = this.deferredUnits.unitOf(this.graph, id, onWire);
        if (unit !== undefined) units.add(unit);
      }
      return units;
    };
    const sets = [...nodes.values()]
      .filter((node) => node.components.componentSet !== undefined)
      .map((node) => node.id);
    for (const unit of this.deferredUnits.take(
      this.graph,
      sets,
      () => unitsOf(near),
      false,
      this.sceneStreamNodesPerFrame,
      true,
    ))
      taken.set(unit.id, unit.whole);
    if (this.deferredUnits.size === 0) return null;
    return taken;
  }

  /**
   * The bulk entries of a streamed page: every unit taken whole, and every
   * node sent alone, in the order one whole bulk visits them.
   */
  private streamedBulkEntries(
    roots: readonly { readonly id: string; readonly node: BaseNode }[],
    taken: ReadonlyMap<string, boolean>,
  ): { readonly node: BaseNode; readonly parentId: string | null }[] {
    const entries: { node: BaseNode; parentId: string | null }[] = [];
    /** Nodes inside a unit taken whole. */
    const whole = new Set<string>();
    for (const root of roots) {
      if (!taken.has(root.id)) continue;
      visitSceneHierarchy([root.id], (id) => {
        const node = this.graph.getNode(id);
        if (node === undefined) return;
        entries.push({ node, parentId: node.parentId });
        const children = autoLayoutPaintOrder(node, this.graph.getChildIds(id));
        if (whole.has(id) || taken.get(id) === true) {
          for (const child of children) whole.add(child);
          return children;
        }
        // Sent alone: its children are units, taken or still owed.
        return children.filter((child) => taken.has(child));
      });
    }
    return entries;
  }

  /**
   * Scope a committed incremental to the part of the page the mirror holds,
   * and pick the deferred roots this frame streams in. A change inside a
   * deferred root is dropped, the root arrives later as it then stands,
   * unless the node is already in the mirror (it moved into a deferred root)
   * or is a component set (instances may draw from it): then the stream
   * finishes, or that set and the way down to it come now.
   */
  private scopeToStreamedScene(
    changedIds: ReadonlySet<string>,
    streamRoots: boolean | 'all',
  ): {
    readonly changed: ReadonlySet<string>;
    readonly roots: readonly TakenSceneUnit[];
  } {
    if (this.deferredUnits.size === 0)
      return { changed: changedIds, roots: [] };
    const onWire = (id: string) => this.registry.isEmitted(id);
    const unitOf = (id: string) =>
      this.deferredUnits.unitOf(
        this.graph,
        id,
        (other) => other !== id && onWire(other),
      );
    const changed = new Set<string>();
    const required = new Set<string>();
    let all = streamRoots === 'all';
    for (const id of changedIds) {
      const node = this.graph.getNode(id);
      const unit = node === undefined ? undefined : unitOf(id);
      if (unit === undefined) {
        changed.add(id);
        continue;
      }
      if (this.registry.isEmitted(id)) {
        all = true;
        changed.add(id);
        continue;
      }
      if (node!.components.componentSet !== undefined) required.add(id);
    }
    const nearView = (): Iterable<string> => {
      if (all || !streamRoots) return [];
      const near = this.sceneStreamFocus?.() ?? null;
      if (near === null) return [];
      const units = new Set<string>();
      for (const id of near) {
        const unit = this.deferredUnits.unitOf(this.graph, id, onWire);
        if (unit !== undefined) units.add(unit);
      }
      return units;
    };
    const roots = this.deferredUnits.take(
      this.graph,
      required,
      nearView,
      all,
      streamRoots ? this.sceneStreamNodesPerFrame : 0,
    );
    devTrace('delta-serializer.scene-stream', () => ({
      serializerId: this.debugId,
      roots: roots.length,
      remaining: this.deferredUnits.size,
      all,
    }));
    return { changed, roots };
  }

  /**
   * Emit one streamed page root and its subtree, exactly as a bulk visits it:
   * parents first, children in paint order, each appended to its parent's
   * mirrored child list. The root's place in the root list is reconciled by
   * the caller.
   */
  private emitStreamedUnit(
    unit: TakenSceneUnit,
    records: RecordV2[],
    arrivals: DeltaArrivals,
    affectedParents: Set<string | null>,
  ): void {
    const head = this.graph.getNode(unit.id);
    // Under a node on the wire, or one sent alone earlier in this batch.
    if (
      head === undefined ||
      (head.parentId !== null &&
        !this.registry.isEmitted(head.parentId) &&
        !arrivals.includes(head.parentId))
    )
      return;
    visitSceneHierarchy([unit.id], (id) => {
      const node = this.graph.getNode(id);
      if (node === undefined) return;
      // Sent alone, its children stay units of their own.
      const children =
        unit.whole || id !== unit.id
          ? autoLayoutPaintOrder(node, this.graph.getChildIds(id))
          : [];
      // Already in the mirror under another parent: it moved in here, which
      // made it a change of this very frame, and the ordinary path re-places
      // it. That path sweeps descendants only for a node new to the mirror,
      // so what moved under it from another deferred root, never emitted,
      // is emitted here, under it.
      if (this.registry.parentOf.has(node.id)) {
        return children;
      }
      const parentId = node.parentId;
      this.emitForeignDependency(node, records);
      records.push({ op: OPS.UPSERT, node, parentId });
      arrivals.record(node.id, parentId);
      // A node reached through one moved in here lands under another parent.
      affectedParents.add(parentId);
      if (parentId !== null)
        appendTo(this.registry.childOrder, parentId, node.id);
      if (node.components.componentPropertyDefs !== undefined) {
        this.componentDefOwnerIds.add(node.id);
      }
      return children;
    });
  }

  private wireInstance(
    node: BaseNode,
    referencePageId = this.instanceResolution?.pageId,
  ) {
    const resolution = this.instanceResolution;
    if (resolution === undefined || referencePageId === undefined) return;
    if (
      referencePageId === resolution.pageId &&
      this.blockedConsumerIds.has(node.id)
    ) {
      return;
    }
    return resolveInstanceWireDependency(
      referencePageId,
      resolution.components,
      node,
    );
  }

  private foreignSource(
    source: ResolvedComponentSet | undefined,
  ): ResolvedComponentSet | undefined {
    if (!source) return;
    const isActiveSceneSource =
      source.address.pageId === this.instanceResolution?.pageId &&
      this.graph.getNode(source.address.nodeId) !== undefined;
    return isActiveSceneSource ? undefined : source;
  }

  private emitForeignDependency(node: BaseNode, records: RecordV2[]): void {
    if (node.components.instance === undefined) {
      if (this.consumerSources.size > 0) this.forgetForeignConsumer(node.id);
      this.foreignVariantUsers.recordAuthoredTargets(node.id, undefined);
      return;
    }
    const definition = this.wireInstance(node)?.source;
    const source = this.foreignSource(definition);
    if (source) this.emitDependency(source, records);
    if (source || this.consumerSources.size > 0) {
      this.recordForeignConsumer(node, source);
    }
  }

  private foreignSwaps(
    node: BaseNode,
    targets: readonly InstanceSwapTarget[] | undefined,
    records: RecordV2[],
    refused: boolean,
  ): void {
    if (refused) this.foreignVariantUsers.refused.add(node.id);
    else this.foreignVariantUsers.refused.delete(node.id);
    const authored = targets?.map((target) => target.setId);
    // Installed instances also rely on their own raw set when it returns.
    const nested = this.foreignVariantUsers.userOwners.has(node.id);
    this.foreignVariantUsers.recordAuthoredTargets(
      node.id,
      nested
        ? [node.components.instance!.componentSetId, ...(authored ?? [])]
        : authored,
    );
    if (!targets) return;
    for (const target of targets) {
      const source = this.foreignSource(target.source);
      if (source) this.emitDependency(source, records);
    }
  }

  private recordForeignConsumer(
    node: BaseNode,
    source: ResolvedComponentSet | undefined,
  ): void {
    const previous = this.consumerSources.get(node.id);
    const next =
      source && dependencyKey(source.address.pageId, source.address.nodeId);
    if (previous === next) return;
    // Keep an orphan qualified to its removed source until the instance is
    // removed or retargeted. The receiver has no definition to retain here.
    const old =
      previous === undefined
        ? undefined
        : this.installedDependencies.get(previous);
    if (
      next === undefined &&
      old &&
      node.components.instance?.componentSetId === old.source.address.nodeId &&
      !this.isLiveForeignRoot(old)
    ) {
      return;
    }
    this.forgetForeignConsumer(node.id);
    if (next !== undefined) {
      this.consumerSources.set(node.id, next);
      this.installedDependencies.get(next)?.consumerIds.add(node.id);
    }
  }

  private forgetForeignConsumer(nodeId: string): void {
    const key = this.consumerSources.get(nodeId);
    if (key === undefined) return;
    this.consumerSources.delete(nodeId);
    this.installedDependencies.get(key)?.consumerIds.delete(nodeId);
    this.foreignVariantUsers.candidates.add(key);
  }

  private readonly recordVariantUsers: NonNullable<
    EncodeContext['recordVariantUsers']
  > = (id, variant, sections) => {
    if (
      (variant !== 0 ||
        sections.instanceOverrides ||
        sections.componentProps?.role === 'instance' ||
        this.foreignVariantUsers.hasTargets(id)) &&
      this.registry.isEmitted(id)
    ) {
      this.foreignVariantUsers.record(id, variant, sections);
    }
  };

  private forgetDependency(
    key: string,
    dependency: InstalledDependency | undefined,
  ): void {
    this.installedDependencies.delete(key);
    this.invalidatedDependencies.delete(key);
    for (const id of dependency?.consumerIds ?? [])
      this.consumerSources.delete(id);
    for (const variant of dependency?.variants ?? []) {
      if (this.foreignVariantUsers.variantOwners.get(variant) === key)
        this.foreignVariantUsers.variantOwners.delete(variant);
    }
  }

  /** Follow receiver references backwards from a source which lost a user.
   * Without an active-page user, every visited source is unreachable, even
   * when the foreign definitions refer to one another in a cycle. */
  private unreachableDependencies(
    start: string,
  ): ReadonlySet<string> | undefined {
    const visited = new Set([start]);
    const pending = [start];
    const usage = this.foreignVariantUsers;
    for (const key of pending) {
      const dependency = this.installedDependencies.get(key);
      if (!dependency) continue;
      // A removed source can keep its qualification for a direct orphan.
      if (
        dependency.consumerIds.size > 0 &&
        !this.isLiveForeignRoot(dependency)
      )
        return;
      for (const user of usage.usersOf(dependency.variants)) {
        const owner = usage.userOwners.get(user);
        if (owner === undefined) return;
        if (visited.has(owner)) continue;
        visited.add(owner);
        pending.push(owner);
      }
    }
    return visited;
  }

  private retireUnusedDependencies(buffer: ArrayBuffer): ArrayBuffer {
    const candidates = this.foreignVariantUsers.candidates;
    if (candidates.size === 0) return buffer;
    const removals: number[] = [];
    for (const candidate of candidates) {
      candidates.delete(candidate);
      if (!this.installedDependencies.has(candidate)) continue;
      for (const key of this.unreachableDependencies(candidate) ?? []) {
        const dependency = this.installedDependencies.get(key);
        if (!dependency) continue;
        this.forgetDependency(key, dependency);
        if (!this.isLiveForeignRoot(dependency)) continue;
        removals.push(dependency.rootWireId);
        this.registry.retireSubtree(
          dependency.source.address.nodeId,
          'unreferenced',
        );
      }
    }
    if (removals.length === 0) return buffer;
    // The REMOVE records follow ordering reconciliation, so only the wire
    // root mirror needs updating. No authored root/scene read is needed.
    const order = this.registry.childOrder.get(null);
    if (order)
      this.registry.childOrder.set(
        null,
        order.filter((id) => this.registry.isEmitted(id)),
      );
    return appendDefinitionRemovals(buffer, removals);
  }

  private emitDependency(
    source: ResolvedComponentSet,
    records: RecordV2[],
  ): void {
    const refreshed: RefreshedDefinition[] = [];
    this.emitDefinitions(source, records, refreshed);
    this.settleDefinitions(refreshed, records);
  }

  /** Each source pauses at a nested reference until its definition is installed. */
  private emitDefinitions(
    source: ResolvedComponentSet,
    records: RecordV2[],
    refreshed: RefreshedDefinition[],
  ): void {
    const key = dependencyKey(source.address.pageId, source.address.nodeId);
    const installed = this.installedDependencies.get(key);
    if (
      installed &&
      this.isLiveForeignRoot(installed) &&
      !this.invalidatedDependencies.has(key)
    )
      return;
    const active = new Set<string>();
    const siblings: DependencySiblingMembership = new Map();
    const emit = (next: ResolvedComponentSet) =>
      this.emitDependencySource(next, records, active, siblings, refreshed);
    const pending = [emit(source)];
    while (pending.length) {
      const next = pending[pending.length - 1]!.next();
      if (next.done) pending.pop();
      else pending.push(emit(next.value));
    }
  }

  /**
   * Remove what the refreshed definitions no longer hold, then send their child
   * orders. Only once all of them are in the batch: a layer that moved from one
   * to another stays, in whichever order the two were sent.
   */
  private settleDefinitions(
    refreshed: readonly RefreshedDefinition[],
    records: RecordV2[],
  ): void {
    const left = refreshed.flatMap(({ previousIds }) => previousIds);
    if (left.length > 0) {
      const isInDefinition = this.heldByDefinitions();
      for (const id of left) {
        const removeId = this.registry.internedId(id);
        if (removeId === undefined || isInDefinition(id)) continue;
        records.push({ op: OPS.REMOVE, removeId });
        this.registry.retireSubtree(id);
      }
    }
    for (const { childLists } of refreshed)
      for (const [parent, children] of childLists)
        this.sendChildOrder(parent, children, undefined, records);
  }

  /** Tells whether the mirror holds a layer as part of a component of another page. */
  private heldByDefinitions(): (id: string) => boolean {
    const roots = new Map<string, InstalledDependency>();
    for (const dependency of this.installedDependencies.values())
      if (this.isLiveForeignRoot(dependency))
        roots.set(dependency.source.address.nodeId, dependency);
    return (id) => {
      if (roots.size === 0) return false;
      let root = id;
      for (
        let parent = this.registry.parentOf.get(root);
        parent;
        parent = this.registry.parentOf.get(root)
      )
        root = parent;
      return roots.get(root)?.nodeIds.has(id) ?? false;
    };
  }

  private *emitDependencySource(
    source: ResolvedComponentSet,
    records: RecordV2[],
    active: Set<string>,
    siblings: DependencySiblingMembership,
    refreshed: RefreshedDefinition[],
  ): Generator<ResolvedComponentSet, void> {
    const key = dependencyKey(source.address.pageId, source.address.nodeId);
    if (active.has(key)) return;
    const installed = this.installedDependencies.get(key);
    if (
      installed &&
      this.isLiveForeignRoot(installed) &&
      !this.invalidatedDependencies.has(key)
    ) {
      return;
    }
    const set = source.scene.getNode(source.address.nodeId);
    if (set === undefined) {
      if (installed && this.isLiveForeignRoot(installed)) {
        records.push({ op: OPS.REMOVE, removeId: installed.rootWireId });
        this.registry.retireSubtree(source.address.nodeId);
      }
      this.forgetDependency(key, installed);
      return;
    }
    active.add(key);
    // The layers of one that was removed went with it, and may be elsewhere now.
    const heldIds =
      installed && this.isLiveForeignRoot(installed) ? installed.nodeIds : [];
    const nodeIds = new Set<string>();
    const variants = new Set<number>();

    const childLists = new Map<string, readonly string[]>();

    const pending: { node: BaseNode; parentId: string | null }[] = [
      { node: set, parentId: null },
    ];
    while (pending.length) {
      const { node: sourceNode, parentId } = pending.pop()!;
      nodeIds.add(sourceNode.id);
      const instance = sourceNode.components.instance;
      if (instance) {
        const definition = this.wireInstance(
          sourceNode,
          source.address.pageId,
        )?.source;
        const nested = this.foreignSource(definition);
        if (nested) yield nested;
        this.foreignVariantUsers.userOwners.set(sourceNode.id, key);
      } else if (
        installed &&
        this.foreignVariantUsers.userOwners.delete(sourceNode.id)
      ) {
        this.foreignVariantUsers.recordAuthoredTargets(
          sourceNode.id,
          undefined,
        );
      }
      const wireNode =
        parentId === null
          ? {
              ...sourceNode,
              components: {
                ...sourceNode.components,
                appearance: {
                  ...sourceNode.components.appearance,
                  visible: false,
                },
              },
            }
          : sourceNode;
      records.push({
        op: OPS.UPSERT,
        node: wireNode,
        parentId,
        sourcePageId: source.address.pageId,
        sourceScene: source.scene,
      });
      const wireId = this.registry.intern(sourceNode.id);
      if (sourceNode.components.componentVariant) {
        variants.add(wireId);
        this.foreignVariantUsers.variantOwners.set(wireId, key);
      }
      const previousParent = this.registry.parentOf.get(sourceNode.id) ?? null;
      if (previousParent !== parentId) {
        const previousOrder = this.registry.childOrder.get(previousParent);
        if (previousOrder !== undefined) {
          this.registry.childOrder.set(
            previousParent,
            previousOrder.filter((id) => id !== sourceNode.id),
          );
        }
      }
      this.registry.parentOf.set(sourceNode.id, parentId);
      const childOrder = this.registry.childOrder.get(parentId);
      let membership = siblings.get(parentId);
      if (membership === undefined || membership.order !== childOrder) {
        membership = { order: childOrder, members: new Set(childOrder) };
        siblings.set(parentId, membership);
      }
      // One membership index per ordered sibling list, rather than scanning
      // the growing list for each node. No derived state survives this DFS.
      if (!membership.members.has(sourceNode.id)) {
        appendTo(this.registry.childOrder, parentId, sourceNode.id);
        membership.order = this.registry.childOrder.get(parentId);
        membership.members.add(sourceNode.id);
      }
      const children = autoLayoutPaintOrder(
        sourceNode,
        source.scene.getChildIds(sourceNode.id),
      );
      if (children.length) childLists.set(sourceNode.id, children);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = source.scene.getNode(children[i]!);
        if (child) pending.push({ node: child, parentId: sourceNode.id });
      }
    }
    const previousIds: string[] = [];
    for (const id of heldIds) if (!nodeIds.has(id)) previousIds.push(id);
    refreshed.push({ previousIds, childLists });
    for (const variant of installed?.variants ?? []) {
      if (
        variants.has(variant) ||
        this.foreignVariantUsers.variantOwners.get(variant) !== key
      )
        continue;
      this.foreignVariantUsers.variantOwners.delete(variant);
      this.foreignVariantUsers.candidates.add(key);
    }
    this.installedDependencies.set(key, {
      source,
      rootWireId: this.registry.intern(set.id),
      nodeIds,
      variants,
      consumerIds: installed?.consumerIds ?? new Set(),
    });
    this.invalidatedDependencies.delete(key);
    active.delete(key);
  }

  /**
   * Split the emitted users of a changed program definition by who owns them.
   * Dirty only active-scene ids (the page graph or its overlay): a node of an
   * installed foreign component source belongs to another Page, and marking it
   * dirty here would read as its removal from this one. Its dependency is
   * invalidated instead, so the next delta re-installs it.
   */
  private invalidateProgramUsers(userIds: readonly string[]): {
    active: string[];
    foreign: boolean;
  } {
    const active: string[] = [];
    let anyForeign = false;
    for (const id of userIds) {
      let foreign = false;
      for (const [key, dependency] of this.installedDependencies) {
        if (!belongsToDependency(dependency.source, dependency.nodeIds, id))
          continue;
        this.invalidatedDependencies.add(key);
        foreign = true;
      }
      anyForeign ||= foreign;
      if (
        !foreign ||
        this.graph.getNode(id) !== undefined ||
        this.localScene.hasGhost(id)
      )
        active.push(id);
    }
    return { active, foreign: anyForeign };
  }

  /** Invalidate the wire dependencies `change` reaches, and the `dependents`
   * among them; their consumers, or `null` when it reaches none. */
  private invalidateComponentSources(
    change: ComponentIndexChange,
    dependents: readonly ComponentNodeAddress[],
  ): readonly string[] | null {
    if (
      change.nodeIds !== undefined &&
      change.componentSetIds.size === 0 &&
      !change.dependentInstances?.length
    )
      return null;
    let invalidated = false;
    for (const [key, dependency] of this.installedDependencies) {
      if (dependency.source.address.pageId !== change.pageId) continue;
      if (
        change.nodeIds !== undefined &&
        ![...change.nodeIds].some((id) =>
          belongsToDependency(dependency.source, dependency.nodeIds, id),
        )
      ) {
        continue;
      }
      this.invalidatedDependencies.add(key);
      const exactSource = this.exactCurrentSource(dependency.source);
      if (exactSource === undefined) {
        for (const consumer of change.dependentInstances ?? []) {
          if (
            consumer.pageId === this.instanceResolution?.pageId &&
            this.consumerSources.get(consumer.nodeId) === key &&
            !this.showsComponent(consumer.nodeId)
          ) {
            this.blockedConsumerIds.add(consumer.nodeId);
          }
        }
      }
      invalidated = true;
    }
    // An instance's records are written from the component it shows, so a set
    // that holds one goes out again too.
    for (const { pageId, nodeId } of dependents) {
      const key = dependencyKey(pageId, nodeId);
      if (!this.installedDependencies.has(key)) continue;
      this.invalidatedDependencies.add(key);
      invalidated = true;
    }
    const active = new Set<string>();
    for (const setId of change.componentSetIds) {
      invalidated = this.invalidateAuthoredUsers(setId, active) || invalidated;
    }
    // Any change can mend what such an instance could not be read for.
    for (const id of this.foreignVariantUsers.refused) {
      const owner = this.foreignVariantUsers.userOwners.get(id);
      if (owner === undefined) continue;
      this.invalidatedDependencies.add(owner);
      invalidated = true;
    }
    if (!invalidated) return null;
    // Walk only the reverse edges reached by this source change. An authored
    // edge is still present when the receiver currently holds variant zero.
    for (const key of this.invalidatedDependencies) {
      const source = this.installedDependencies.get(key)?.source;
      if (source) this.invalidateAuthoredUsers(source.address.nodeId, active);
    }
    for (const id of active) this.invalidatedLocalConsumers.add(id);
    return [
      ...new Set([
        ...active,
        ...this.dependencyConsumers(this.invalidatedDependencies),
      ]),
    ];
  }

  /** Whether an instance has its component somewhere, another page included. */
  private showsComponent(instanceId: string): boolean {
    const node = this.graph.getNode(instanceId);
    return node !== undefined && this.wireInstance(node) !== undefined;
  }

  private invalidateAuthoredUsers(setId: string, active: Set<string>): boolean {
    const users = this.foreignVariantUsers.authoredUsersOf(setId);
    if (!users) return false;
    for (const id of users) {
      const owner = this.foreignVariantUsers.userOwners.get(id);
      if (owner === undefined) active.add(id);
      else this.invalidatedDependencies.add(owner);
    }
    return true;
  }

  private dependencyConsumers(keys: ReadonlySet<string>): Set<string> {
    const pending = new Set(keys);
    const result = new Set<string>();
    const usage = this.foreignVariantUsers;
    for (const key of pending) {
      const dependency = this.installedDependencies.get(key);
      if (!dependency) continue;
      for (const id of dependency.consumerIds) result.add(id);
      for (const id of usage.usersOf(dependency.variants)) {
        const owner = usage.userOwners.get(id);
        if (owner === undefined) result.add(id);
        else pending.add(owner);
      }
    }
    return result;
  }

  /** Capture active-page consumers while the component index still owns the
   * exact reverse relation (including source deletion notifications). A
   * repainted source repaints them itself, but for what their records repeat. */
  private invalidateLocalConsumers(
    change: ComponentIndexChange,
    elsewhere: ComponentNodeAddress[],
  ): readonly string[] {
    const resolution = this.instanceResolution;
    if (resolution === undefined) return [];
    const added: string[] = [];
    const repaints = repaintsOnlyFills(change);
    for (const id of componentSourceConsumers(
      {
        pageId: resolution.pageId,
        graph: this.graph,
        components: resolution.components,
      },
      change,
      elsewhere,
    )) {
      if (this.invalidatedLocalConsumers.has(id)) continue;
      if (repaints && !this.registry.repeatsPaint(id)) continue;
      this.invalidatedLocalConsumers.add(id);
      added.push(id);
    }
    return added;
  }

  private withInvalidatedLocalConsumers(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    if (this.invalidatedLocalConsumers.size === 0) return changedIds;
    const expanded = new Set(changedIds);
    for (const id of this.invalidatedLocalConsumers) expanded.add(id);
    this.invalidatedLocalConsumers.clear();
    return expanded;
  }

  private refreshInvalidatedDependencies(records: RecordV2[]): Set<string> {
    const consumerIds =
      this.invalidatedDependencies.size === 0
        ? new Set<string>()
        : this.dependencyConsumers(this.invalidatedDependencies);
    const pending = [...this.invalidatedDependencies];
    const refreshed: RefreshedDefinition[] = [];
    for (const key of pending) {
      const dependency = this.installedDependencies.get(key);
      if (dependency === undefined) continue;
      const currentSource = this.exactCurrentSource(dependency.source);
      if (currentSource === undefined) {
        if (this.isLiveForeignRoot(dependency)) {
          records.push({ op: OPS.REMOVE, removeId: dependency.rootWireId });
          this.registry.retireSubtree(dependency.source.address.nodeId);
        }
        this.invalidatedDependencies.delete(key);
      } else {
        for (const nodeId of dependency.consumerIds) {
          this.blockedConsumerIds.delete(nodeId);
        }
        this.emitDefinitions(currentSource, records, refreshed);
      }
      for (const address of this.instanceResolution?.components.getInstances(
        dependency.source.address,
      ) ?? []) {
        if (address.pageId === this.instanceResolution?.pageId) {
          consumerIds.add(address.nodeId);
        }
      }
    }
    this.settleDefinitions(refreshed, records);
    // An instance that only a preview shows is in no index.
    if (pending.length > 0)
      for (const id of this.localScene.ghostIds())
        if (this.localScene.getEffectiveNode(id)?.components.instance)
          consumerIds.add(id);
    return consumerIds;
  }

  /** Whether an invalidated definition is no longer on the page it came from. */
  private lostDefinition(): boolean {
    for (const key of this.invalidatedDependencies) {
      const dependency = this.installedDependencies.get(key);
      if (dependency && !this.exactCurrentSource(dependency.source))
        return true;
    }
    return false;
  }

  /** Re-resolve without allowing a raw id to migrate to another source page. */
  private exactCurrentSource(
    previous: ResolvedComponentSet,
  ): ResolvedComponentSet | undefined {
    const current = this.instanceResolution?.components.resolveComponentSet(
      previous.address,
    );
    return current?.address.pageId === previous.address.pageId &&
      current.address.nodeId === previous.address.nodeId
      ? current
      : undefined;
  }

  /**
   * Incremental delta from the engine's dirty-pull. A changed node absent from
   * the graph (or no longer serializable) → REMOVE + recursive intern
   * retirement; present + serializable → UPSERT. After processing the changed
   * ids, each affected parent's child order is reconciled against the order
   * the mirror predictably holds: divergence emits a REORDER (full list).
   *
   * OVERLAY DIFF (task 9b.1): while an overlay is ACTIVE, or just transitioned
   * active → pass-through this frame, the delta is O(overlay), not O(scene).
   * The committed graph does NOT change during a drag/preview (the gesture
   * writes to PRESENCE + the LocalScene overlay, never the Yjs graph), so the
   * committed nodes are already in the Rust mirror from the last committed-graph
   * delta / bulk. Only the overlay's contribution moves between two frames, so
   * `serializeOverlayIncremental` emits exactly the changed overlay entries
   * (ghosts + overridden/reparented/hidden/reordered reals) PLUS the normal
   * committed-graph dirty-pull (a committed edit CAN still land mid-overlay).
   * No re-bulk → the Rust tile cache is no longer invalidated wholesale each
   * frame; only the changed nodes' tiles dirty (the 212ms→<16ms win).
   *
   * The diff is byte-identical to what a `serializeBulk()` would have produced
   * that frame (the bulk is the equivalence reference: covered by
   * `DeltaSerializerV2.overlay.test.ts`).
   *
   * SHARED-DRAIN CONTRACT (`changedIds` arg): `getRecentNodeChanges()` is a
   * drain-once journal: the first consumer detaches it. When the
   * serializer runs behind `RenderCoreCanvasEngine`, the tracker's `poll()`
   * ALREADY drained the graph
   * before this serialize, so a second pull here would come back EMPTY and the
   * delta would silently drop every committed edit (the text-edit-no-repaint
   * bug). Callers that own the drain pass the tracker's already-flushed node-id
   * set in `changedIds`; this serializer then consumes THAT set and does NOT
   * touch the graph accumulators. Standalone callers (the integration spike,
   * tests) omit the arg and the serializer pulls + drains the graph itself: the
   * single-consumer case where competing for the drain is correct.
   */
  serializeIncremental(
    changedIds?: ReadonlySet<string>,
    positionWitness?: CommittedPositionChanges,
    /**
     * Whether this frame may stream deferred page roots in (default). The
     * engine passes `false` while render-core is still painting what it
     * already holds, so the visible canvas finishes before more arrives, and
     * `'all'` where the mirror must hold the whole page now (an export, a
     * settled capture). Roots a change requires are emitted regardless.
     */
    streamRoots: boolean | 'all' = true,
    /** Those of `changedIds` only a preview changed (`DirtyFlags.overlayOnlyNodes`). */
    overlayOnlyIds?: ReadonlySet<string>,
  ): ArrayBuffer {
    // Choose reseeding before opening an incremental collector: a nested
    // bulk would publish its deferred tail, then have it overwritten by the
    // outer incremental's empty collector.
    if (
      this.needsBulkReseed ||
      // The overlay diff refreshes an edited definition in place. One that left
      // its page starts the mirror over, with whatever the preview built on it.
      ((overlayActive(this.localScene) || this.overlayWasActive) &&
        this.lostDefinition()) ||
      // A preview overlay over a page still streaming in: the overlay diff
      // works against a complete mirror, so complete it with a whole bulk.
      (this.deferredUnits.size > 0 && overlayActive(this.localScene))
    ) {
      return this.serializeBulk();
    }
    const staged = this.stagedArrivals;
    let stagedSlice: readonly string[] = [];
    if (staged !== null) {
      // The slice first: a landing whose last nodes go now reveals with them.
      stagedSlice = staged.takeSlice();
      const revealed = staged.takeReveal();
      const incoming = changedIds ?? this.drainGraphChanges();
      changedIds = this.withoutWithheld(incoming);
      // Shown as they are on the wire: nothing that depends on them changed.
      this.revealOnly = new Set(revealed.filter((id) => !incoming.has(id)));
      this.revealing = revealed.length === 0 ? EMPTY_REVEAL : new Set(revealed);
    }
    const owed = this.pendingInstanceTextIds();
    let changed = changedIds;
    let tailOnly = false;
    if (owed.length > 0) {
      const owedSet = new Set(owed);
      const incoming = changedIds ?? this.drainGraphChanges();
      tailOnly = [...incoming].every((id) => owedSet.has(id));
      changed = new Set([...incoming, ...owed]);
    }
    const collected = { ids: new Set<string>(), measured: new Set<string>() };
    this.collectingDeferred = collected;
    try {
      this.positionWitness = positionWitness;
      const buffer = this.serializeIncrementalAttempt(
        changed,
        streamRoots,
        stagedSlice,
        overlayOnlyIds,
      );
      // A batch sent for nothing but owed text has to get somewhere: measure a
      // text, or settle an instance owed before. Text measured earlier settles
      // one without being charged, and so does text too large for any batch.
      // Each counts once until something else changes, so this ends; a batch
      // that adds nothing drops the debt rather than spinning, and those
      // occurrences keep their source boxes. What only this batch came to owe
      // is not part of that debt.
      const before = this.deferredInstanceText;
      const progress = new Set(tailOnly ? this.instanceTextProgress : []);
      const known = progress.size;
      for (const key of collected.measured) progress.add(key);
      for (const id of before) if (!collected.ids.has(id)) progress.add(id);
      const stalled = tailOnly && progress.size === known;
      this.deferredInstanceText = stalled
        ? new Set([...collected.ids].filter((id) => !before.has(id)))
        : collected.ids;
      this.instanceTextProgress = progress;
      return buffer;
    } catch (error) {
      this.needsBulkReseed = true;
      throw error;
    } finally {
      this.positionWitness = undefined;
      this.revealing = EMPTY_REVEAL;
      this.collectingDeferred = null;
    }
  }

  /** Drop staged nodes not on the wire yet: they arrive with their slice. */
  private withoutWithheld(ids: ReadonlySet<string>): ReadonlySet<string> {
    const staged = this.stagedArrivals;
    if (staged === null) return ids;
    let out: Set<string> | null = null;
    for (const id of ids) {
      if (!staged.isStaged(id) || this.registry.isEmitted(id)) continue;
      out ??= new Set(ids);
      out.delete(id);
    }
    return out ?? ids;
  }

  private serializeIncrementalAttempt(
    changedIds: ReadonlySet<string> | undefined,
    streamRoots: boolean | 'all',
    stagedSlice: readonly string[] = [],
    overlayOnlyIds?: ReadonlySet<string>,
  ): ArrayBuffer {
    const revealOnly = this.revealOnly;
    this.revealOnly = EMPTY_REVEAL;
    // Revealed ids join after every dependency expansion: re-encoded alone.
    const withRevealed = (ids: ReadonlySet<string>): ReadonlySet<string> =>
      revealOnly.size === 0 ? ids : new Set([...ids, ...revealOnly]);
    const dependencyRecords: RecordV2[] = [];
    const incoming = changedIds ?? this.drainGraphChanges();
    const repainted = this.repaintedNodes(incoming, overlayOnlyIds);
    const graphChanged = this.withInvalidatedLocalConsumers(
      this.withInstancesRepeating(repainted, without(incoming, repainted)),
    );
    this.refreshBlockedConsumers(graphChanged);
    const sourceConsumers =
      this.refreshInvalidatedDependencies(dependencyRecords);
    const allChanged =
      sourceConsumers.size === 0
        ? graphChanged
        : new Set([...graphChanged, ...sourceConsumers]);
    if (overlayActive(this.localScene) || this.overlayWasActive) {
      const dependents = this.withDependentInstances(allChanged);
      const committedChanged = this.withOuterAutoLayoutDependents(dependents);
      const overlayAffected = without(this.invalidatedOverlayIds, repainted);
      const sources = this.withOverlayComponentConsumers(
        new Set([...committedChanged, ...overlayAffected]),
        committedChanged,
      );
      // Containers around what changed, in the effective hierarchy. A committed
      // container is a seed only where the preview placed it elsewhere: it is
      // encoded under that effective parent, which must lay it out. One whose
      // solve reallocates a nested container pulls that one in during the
      // encode.
      const seeds = new Set([...dependents, ...overlayAffected]);
      for (const id of sources)
        if (
          !committedChanged.has(id) ||
          this.localScene.getEffectiveParentId(id) !==
            (this.graph.getNode(id)?.parentId ?? null)
        )
          seeds.add(id);
      const effectiveChanged = withRevealed(
        this.withoutWithheld(
          new Set([
            ...sources,
            ...this.withEffectiveAutoLayoutDependents(seeds),
          ]),
        ),
      );
      // A container of something else that changed goes out whole.
      for (const id of effectiveChanged) repainted.delete(id);
      const sourceVersion = this.graph.getVersion();
      const structure = this.localScene.size();
      const allowRootPositions =
        this.positionWitness !== undefined &&
        !this.positionWitness.tokens &&
        this.revealing.size === 0 &&
        this.overlayPrevCarriable &&
        this.overlaySourceVersion === sourceVersion &&
        structure.ghosts === 0 &&
        structure.reparents === 0 &&
        structure.hidden === 0 &&
        structure.reorders === 0;
      // Asked for every dragged root: one scan answers until an install.
      let foreignRoots: boolean | undefined;
      const result = serializeOverlayIncremental({
        dependencyRecords,
        encodeContext: this.encodeCtx(),
        localScene: this.localScene,
        overlayPrev: this.overlayPrev,
        allowRootPositions,
        committedChanged: effectiveChanged,
        repainted,
        previewOnly: this.previewOnly(
          overlayAffected,
          allChanged,
          overlayOnlyIds,
        ),
        holdsCommitted: this.pushedGraphVersion === sourceVersion,
        ...(this.overlayPrevCarriable && this.overlayPrev.size > 0
          ? { overlayChanged: effectiveChanged }
          : {}),
        installForeignSource: (node, records) => {
          const before = records.length;
          this.emitForeignDependency(node, records);
          if (records.length !== before) foreignRoots = undefined;
        },
        heldByDefinitions: () => this.heldByDefinitions(),
        hasForeignRoots: () => (foreignRoots ??= this.hasLiveForeignRoots()),
        ...(this.stagedArrivals
          ? {
              stagedSlice,
              isWithheld: (id: string) =>
                this.stagedArrivals!.isStaged(id) &&
                !this.registry.isEmitted(id),
            }
          : {}),
      });
      this.overlayPrev = result.overlayPrev;
      this.overlaySourceVersion = sourceVersion;
      this.pushedGraphVersion = sourceVersion;
      this.overlayPrevCarriable = true;
      this.overlayWasActive = result.overlayWasActive;
      this.invalidatedOverlayIds.clear();
      this.repaintedOverlayIds.clear();
      for (const id of result.affectedIds) {
        if (
          this.localScene.getEffectiveNode(id)?.components.text === undefined
        ) {
          this.textLayoutIdentity.delete(id);
        }
      }
      this.recordTextLayoutUpserts(result.records);
      const buffer = this.retireUnusedDependencies(result.buffer);
      devTrace('delta-serializer.overlay-incremental', () => ({
        serializerId: this.debugId,
        committedChanged: [...effectiveChanged],
        overlayIds: [...this.overlayPrev.keys()],
        overlayWasActive: this.overlayWasActive,
        overlaySize: this.localScene.size(),
        byteLength: buffer.byteLength,
      }));
      return buffer;
    }

    const streamed = this.scopeToStreamedScene(
      this.withOuterAutoLayoutDependents(
        this.withDependentInstances(allChanged),
      ),
      streamRoots,
    );
    const committedChanged = withRevealed(
      this.withoutWithheld(streamed.changed),
    );
    // A container of something else that changed goes out whole.
    for (const id of committedChanged) repainted.delete(id);
    this.pushedGraphVersion = this.graph.getVersion();
    const buffer = this.retireUnusedDependencies(
      this.serializeCommittedIncremental(
        committedChanged,
        repainted,
        dependencyRecords,
        streamed.roots,
        stagedSlice,
      ),
    );
    if (
      committedChanged.size > 0 ||
      repainted.size > 0 ||
      dependencyRecords.length > 0 ||
      streamed.roots.length > 0 ||
      stagedSlice.length > 0
    ) {
      devTrace('delta-serializer.committed-incremental', () => ({
        serializerId: this.debugId,
        changedIds: [...committedChanged, ...repainted.keys()],
        byteLength: buffer.byteLength,
      }));
    }
    return buffer;
  }

  /**
   * The nodes of this batch whose every change was a repaint, previewed,
   * released or committed, as they read now. Images and programs are recorded
   * with the whole node, a text's own coloured words are not its layer's, and
   * an instance paints over its component only what it is marked to.
   */
  private repaintedNodes(
    changedIds: ReadonlySet<string>,
    overlayOnlyIds: ReadonlySet<string> | undefined,
  ): Map<string, BaseNode> {
    const repainted = new Map<string, BaseNode>();
    for (const id of new Set([...this.repaintedOverlayIds, ...changedIds])) {
      const previewed = this.invalidatedOverlayIds.has(id);
      const committed = changedIds.has(id) && !overlayOnlyIds?.has(id);
      if (previewed ? !this.repaintedOverlayIds.has(id) : !committed) continue;
      if (
        committed &&
        !touchesOnlyFills(this.positionWitness?.nodeTouches.get(id))
      )
        continue;
      const node = this.localScene.getEffectiveNode(id);
      if (
        node === undefined ||
        this.revealing.has(id) ||
        this.stagedArrivals?.isStaged(id) ||
        !this.registry.isEmitted(id) ||
        node.components.instance !== undefined ||
        this.registry.usesResources(id) ||
        !node.components.fills?.fills.every(paintsWithoutResources) ||
        (node.components.text !== undefined &&
          hasTextFillOverrides(node.components.text))
      )
        continue;
      repainted.set(id, node);
    }
    return repainted;
  }

  /** `ids` and the instances whose records repeat a fill of `repainted`. */
  private withInstancesRepeating(
    repainted: ReadonlyMap<string, BaseNode>,
    ids: ReadonlySet<string>,
  ): ReadonlySet<string> {
    const resolution = this.instanceResolution;
    if (resolution === undefined || repainted.size === 0) return ids;
    const repeating = [
      ...componentSourceConsumers(
        {
          pageId: resolution.pageId,
          graph: this.graph,
          components: resolution.components,
        },
        this.componentSetsAround(repainted.keys()),
      ),
    ].filter((id) => this.registry.repeatsPaint(id));
    return repeating.length === 0 ? ids : new Set([...ids, ...repeating]);
  }

  /** The component sets `ids` belong to, committed or previewed. */
  private componentSetsAround(ids: Iterable<string>): Set<string> {
    const nodes = [...ids];
    const sets = owningComponentSetIds(this.effectiveHierarchy(), nodes);
    for (const id of owningComponentSetIds(
      committedHierarchy(this.graph),
      nodes,
    ))
      sets.add(id);
    return sets;
  }

  private effectiveHierarchy(): ComponentSourceHierarchy {
    return {
      getNode: (id) => this.localScene.getEffectiveNode(id),
      getParentId: (id) => this.localScene.getEffectiveParentId(id),
    };
  }

  /**
   * The nodes only a preview changed, and whose record depends on nothing but
   * themselves: an instance also draws its component, a Flex container is what
   * lays its children out, and a revealed node goes out for its visibility.
   */
  private previewOnly(
    overlayAffected: ReadonlySet<string>,
    changedIds: ReadonlySet<string>,
    overlayOnlyIds: ReadonlySet<string> | undefined,
  ): ReadonlySet<string> {
    const only = new Set<string>();
    for (const id of overlayAffected) {
      if (changedIds.has(id) && !overlayOnlyIds?.has(id)) continue;
      if (this.revealing.has(id)) continue;
      const components = this.localScene.getEffectiveNode(id)?.components;
      if (
        components !== undefined &&
        components.instance === undefined &&
        components.children?.flexLayout === undefined
      )
        only.add(id);
    }
    return only;
  }

  /** An explicit edit of an orphaned instance may intentionally pick a new source. */
  private refreshBlockedConsumers(changedIds: ReadonlySet<string>): void {
    const resolution = this.instanceResolution;
    if (resolution === undefined || this.blockedConsumerIds.size === 0) return;
    for (const nodeId of changedIds) {
      if (!this.blockedConsumerIds.has(nodeId)) continue;
      const node = this.graph.getNode(nodeId);
      if (
        node === undefined ||
        resolveInstanceWireDependency(
          resolution.pageId,
          resolution.components,
          node,
        ) !== undefined
      ) {
        this.blockedConsumerIds.delete(nodeId);
      }
    }
  }

  /** A source-set definition/default edit changes every instance's effective
   * property values even though the instance Y.Map itself was untouched. */
  private withDependentInstances(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    const expandedForReinterning =
      this.withInstancesOfReinternedVariants(changedIds);
    // A live index already publishes the exact affected consumers. The scan is
    // only for standalone readers without those canonical notifications.
    if (
      this.instanceResolution &&
      isComponentIndexChangeSource(this.instanceResolution.components)
    ) {
      return expandedForReinterning;
    }
    const sourceSets = new Set<string>();
    for (const id of changedIds) {
      const wasOwner = this.componentDefOwnerIds.has(id);
      const isOwner =
        this.graph.getNode(id)?.components.componentPropertyDefs !== undefined;
      if (wasOwner || isOwner) sourceSets.add(id);
      if (isOwner) this.componentDefOwnerIds.add(id);
      else this.componentDefOwnerIds.delete(id);
    }
    if (sourceSets.size === 0) return expandedForReinterning;
    const expanded = new Set(expandedForReinterning);
    for (const node of this.graph.getAllNodes().values()) {
      const setId = node.components.instance?.componentSetId;
      if (setId !== undefined && sourceSets.has(setId)) expanded.add(node.id);
    }
    return expanded;
  }

  /** Re-emit each enclosing Flex container, so its children are laid out again
   * in the same frame as the edit. The encode appends the children that solve
   * moves (`projectWireAutoLayout`); one it leaves in place is not sent, as the
   * receiver paints every node it is sent again. */
  private withOuterAutoLayoutDependents(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    return this.withAutoLayoutDependents(
      changedIds,
      (id) => this.graph.getNode(id),
      (_id, node) => node?.parentId,
    );
  }

  /** Overlay counterpart of `withOuterAutoLayoutDependents`, reading the
   * merged hierarchy so reparented reals and ghosts participate correctly. */
  private withEffectiveAutoLayoutDependents(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    return this.withAutoLayoutDependents(
      changedIds,
      (id) => this.localScene.getEffectiveNode(id),
      (id) => this.localScene.getEffectiveParentId(id),
    );
  }

  private withAutoLayoutDependents(
    changedIds: ReadonlySet<string>,
    getNode: (id: string) => BaseNode | undefined,
    parentOf: (
      id: string,
      node: BaseNode | undefined,
    ) => string | null | undefined,
  ): ReadonlySet<string> {
    const containers = new Set<string>();
    // A departing container is off the canvas until its departure ends, which
    // marks its survivors dirty: removing it part by part costs each part only
    // its own nodes, not the islands around them.
    const departing = this.stagedArrivals?.isDeparting.bind(
      this.stagedArrivals,
    );
    const climb = (start: string | null | undefined) => {
      for (let id = start; id != null;) {
        if (containers.has(id) || departing?.(id)) break;
        const parent = getNode(id);
        if (!parent?.components.children?.flexLayout) break;
        containers.add(id);
        id = parentOf(id, parent);
      }
    };
    for (const changedId of changedIds) {
      const child = getNode(changedId);
      if (child?.components.children?.flexLayout && !departing?.(changedId))
        containers.add(child.id);
      const parentId = parentOf(changedId, child);
      climb(parentId);
      // A node removed or moved away leaves the layout it was emitted in.
      const wireParent = this.registry.parentOf.get(changedId);
      if (wireParent !== undefined && wireParent !== parentId)
        climb(wireParent);
    }
    if (containers.size === 0) return changedIds;
    return new Set([...changedIds, ...containers]);
  }

  /** Preview edits to an active-page component source have no persisted index
   * event, so derive their owning sets from both effective and committed
   * ancestry and include every indexed consumer in the same wire frame. The
   * committed walk catches a source child preview-reparented out of its set. */
  private withOverlayComponentConsumers(
    changedIds: ReadonlySet<string>,
    committedChanged: ReadonlySet<string>,
  ): ReadonlySet<string> {
    const resolution = this.instanceResolution;
    if (resolution === undefined) return changedIds;
    const effectiveParent = (id: string) => {
      const parentId = this.localScene.getEffectiveParent(id);
      return parentId ? this.localScene.getEffectiveNode(parentId) : undefined;
    };
    const sourceEdits: string[] = [];
    for (const changedId of changedIds) {
      const effective = this.localScene.getEffectiveNode(changedId);
      const committed = this.graph.getNode(changedId);
      if (
        (isComponentIndexChangeSource(resolution.components) ||
          !committedChanged.has(changedId)) &&
        isComponentSourcePlacementChange(committed, effective, effectiveParent)
      )
        continue;
      sourceEdits.push(changedId);
    }
    if (sourceEdits.length === 0) return changedIds;
    const componentSetIds = this.componentSetsAround(sourceEdits);
    if (componentSetIds.size === 0) return changedIds;
    const expanded = new Set(changedIds);
    for (const id of componentSourceConsumers(
      {
        pageId: resolution.pageId,
        graph: this.graph,
        components: resolution.components,
      },
      componentSetIds,
    ))
      expanded.add(id);
    return expanded;
  }

  /**
   * Re-emit every instance whose variant was assigned a NEW wire number.
   *
   * An instance carries its variant by that number. Interning is monotonic and a
   * REMOVE retires the entry, so a variant that comes back, an undone delete,
   * is a different number to the mirror while the untouched instances still hold
   * the old one and resolve to nothing. On screen the component reappears in the
   * layers panel and its instances stay blank until something unrelated forces
   * them to re-emit.
   *
   * Only a RETURN triggers the scene walk (a node interned for the first time
   * is nobody's stale reference) so an ordinary incremental never pays for it.
   */
  private withInstancesOfReinternedVariants(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    // Read off the changed set itself, which is small, so the scene walk below
    // happens only when something actually returns.
    let returning: Set<string> | null = null;
    for (const id of changedIds) {
      if (this.registry.wasRetired(id)) (returning ??= new Set()).add(id);
    }
    if (returning === null) return changedIds;

    let expanded: Set<string> | null = null;
    for (const node of this.graph.getAllNodes().values()) {
      const variantId = node.components.instance?.variantId;
      if (variantId === undefined || !returning.has(variantId)) continue;
      if (changedIds.has(node.id)) continue;
      expanded ??= new Set(changedIds);
      expanded.add(node.id);
    }
    return expanded ?? changedIds;
  }

  /** The standalone serializer consumes one coherent journal; frame rendering
   * passes DirtyTracker's already-owned ids instead of draining again. */
  private drainGraphChanges(): ReadonlySet<string> {
    return new Set(this.graph.getRecentNodeChanges().keys());
  }

  /** The committed-graph incremental body, over an already-resolved changed set. */
  private serializeCommittedIncremental(
    changedIds: ReadonlySet<string>,
    repainted: ReadonlyMap<string, BaseNode>,
    dependencyRecords: RecordV2[] = [],
    streamedUnits: readonly TakenSceneUnit[] = [],
    stagedSlice: readonly string[] = [],
  ): ArrayBuffer {
    const records: RecordV2[] = dependencyRecords;
    const affectedParents = new Set<string | null>();
    /** Ids newly arrived under each parent, in UPSERT emission order: the
     *  order the mirror's upsert APPENDS them to the parent's child list. */
    const arrivals = new DeltaArrivals(this.registry);

    // Staged nodes, parents first, each under a parent already on the wire.
    for (const id of stagedSlice) {
      const node = this.graph.getNode(id);
      if (node === undefined || this.registry.isEmitted(id)) continue;
      const parentId = node.parentId;
      this.emitForeignDependency(node, records);
      records.push({ op: OPS.UPSERT, node, parentId });
      arrivals.record(id, parentId);
      affectedParents.add(parentId);
      if (node.components.componentPropertyDefs !== undefined)
        this.componentDefOwnerIds.add(id);
    }

    // Streamed units and dirty ids can describe the same arrival.
    for (const unit of streamedUnits)
      this.emitStreamedUnit(unit, records, arrivals, affectedParents);

    for (const node of repainted.values())
      records.push({ op: OPS.FILLS, node });

    const departed: string[] = [];
    for (const nodeId of changedIds) {
      if (arrivals.includes(nodeId)) continue;
      const node = this.graph.getNode(nodeId);

      // Gone from the graph, or present but outside the serializable scene
      // (text, or (re)parented under a text ancestor).
      if (node === undefined || !isSerializable(node)) {
        departed.push(nodeId);
        continue;
      }

      // POSITION preserves the acknowledged parent and child order. Its
      // witness excludes insertion, reparenting, index and child-list changes.
      // Structural changes elsewhere in this batch still reconcile below.
      this.emitForeignDependency(node, records);
      if (this.positionAdmitted(node)) {
        records.push({ op: OPS.POSITION, node, parentId: null });
        continue;
      }
      const wasEmitted = this.registry.isEmitted(nodeId);
      const oldParent = this.registry.parentOf.get(nodeId) ?? null;
      records.push({ op: OPS.UPSERT, node, parentId: node.parentId });
      const newParent = node.parentId;

      if (!wasEmitted || oldParent !== newParent) {
        // Brand-new id, or a reparent: the mirror's upsert APPENDS it at the
        // END of the new parent's child list.
        if (wasEmitted) affectedParents.add(oldParent);
        affectedParents.add(newParent);
        arrivals.record(nodeId, newParent);
        if (!wasEmitted) {
          // Fresh arrival to the serializable scene: a subtree moving BACK
          // from under a text ancestor surfaces only its root in changedIds
          // (the engine fires no per-descendant signal for a reparent), so its
          // previously-retired descendants must be re-emitted here or they
          // stay orphaned in the mirror until the next bulk.
          this.emitUninternedDescendants(
            nodeId,
            records,
            arrivals,
            affectedParents,
          );
        }
      } else {
        // Same parent, but SYS_INDEX may have moved it within the list (the
        // mirror keeps its position). Reconcile detects the divergence.
        affectedParents.add(newParent);
      }
      if (this.graph.getChildIds(nodeId).length > 0) {
        affectedParents.add(nodeId);
      }
    }

    // Departures go last: by then every layer that moved out of a departed
    // parent has left it on the reader too, so it keeps its id and its
    // children. A REMOVE ahead of the move would retire ids that records
    // already in this batch refer to.
    //
    // A direct removeNode surfaces every descendant too (each Y.Map entry is
    // deleted), but a subtree that LEAVES the serializable scene (reparent
    // under a text ancestor) surfaces only its root: the recursive retirement
    // through our own childOrder mirror covers both paths, so interned ids
    // never leak and an already-retired id is skipped here.
    const isInDefinition =
      departed.length > 0 ? this.heldByDefinitions() : undefined;
    for (const nodeId of departed) {
      const removeId = this.registry.internedId(nodeId);
      if (removeId === undefined || !this.registry.isEmitted(nodeId)) continue;
      // It went into a component of another page, which sent it already.
      if (isInDefinition?.(nodeId)) continue;
      affectedParents.add(this.registry.parentOf.get(nodeId) ?? null);
      records.push({ op: OPS.REMOVE, removeId });
      if (this.graph.getNode(nodeId) === undefined)
        this.textLayoutIdentity.delete(nodeId);
      this.registry.retireSubtree(nodeId);
    }

    for (const parent of affectedParents) {
      this.reconcileChildOrder(parent, arrivals.childrenOf(parent), records);
    }

    // Pass-through frame: the overlay contributes nothing, so any prior overlay
    // snapshot is stale; clear it so a later activate diffs from empty.
    this.invalidatedOverlayIds.clear();
    this.repaintedOverlayIds.clear();
    this.overlayWasActive = false;
    this.overlaySourceVersion = null;
    if (this.overlayPrev.size > 0) this.overlayPrev.clear();
    this.overlayPrevCarriable = false;

    const buffer = encodeRecords(records, 0, this.encodeCtx());
    this.recordTextLayoutUpserts(records);
    return buffer;
  }

  private recordTextLayoutUpserts(records: readonly RecordV2[]): void {
    for (const record of records) {
      if (record.op === OPS.REMOVE || record.op === OPS.REORDER) continue;
      const { node } = record;
      if (node.components.text === undefined) {
        this.textLayoutIdentity.delete(node.id);
        continue;
      }
      const previous = this.textLayoutIdentity.get(node.id);
      this.textLayoutIdentity.set(node.id, {
        revision: previous === undefined ? 1 : previous.revision + 1,
        geometry: JSON.stringify(node.components.transform),
        payload:
          record.op !== OPS.UPSERT && previous !== undefined
            ? previous.payload
            : textLayoutPayload(node),
      });
    }
  }

  /** Removed sources retain qualification entries until an explicit rebind.
   * Only their still-emitted roots contribute receiver membership. */
  private hasLiveForeignRoots(): boolean {
    for (const dependency of this.installedDependencies.values()) {
      if (this.isLiveForeignRoot(dependency)) return true;
    }
    return false;
  }

  private isLiveForeignRoot(dependency: InstalledDependency): boolean {
    const rootId = dependency.source.address.nodeId;
    return (
      this.registry.internedId(rootId) === dependency.rootWireId &&
      this.registry.parentOf.get(rootId) === null
    );
  }

  /**
   * REORDER RULE. Predict the order the Rust mirror holds after this batch's
   * UPSERT/REMOVE records: (old cached list − departed ids) + newly-arrived
   * ids APPENDED AT THE END (the pool's upsert appends). If the graph's actual
   * child order differs, emit a REORDER with the FULL ordered list. This
   * covers pure reorders AND insert/move at an index mid-list. Either way the
   * cache is updated to the actual order (post-REORDER the mirror holds it;
   * without one, predicted === actual).
   */
  private reconcileChildOrder(
    parent: string | null,
    arrived: readonly string[] | undefined,
    records: RecordV2[],
  ): void {
    if (parent !== null && !this.registry.isEmitted(parent)) {
      // Parent retired (or never emitted) this batch: its own REMOVE cascades
      // the children on the reader side; nothing to reorder.
      this.registry.childOrder.delete(parent);
      return;
    }

    const structuralChildIds =
      parent === null
        ? this.graph.getRootIds()
        : this.graph.getChildIds(parent);
    const childIds =
      parent === null
        ? structuralChildIds
        : autoLayoutPaintOrder(this.graph.getNode(parent), structuralChildIds);
    this.sendChildOrder(parent, childIds, arrived, records);
  }

  /** The REORDER RULE for children whose own records are in the batch. */
  private sendChildOrder(
    parent: string | null,
    childIds: readonly string[],
    arrived: readonly string[] | undefined,
    records: RecordV2[],
  ): void {
    // Keep authored order separate from the receiver's hidden definitions.
    // Their existing slots are composed once, below, from the live mirror.
    const actual = childIds.filter(
      (id) =>
        this.registry.isEmitted(id) &&
        this.registry.parentOf.get(id) === parent,
    );

    const cached = this.registry.childOrder.get(parent) ?? [];
    const predicted = cached.filter(
      (id) =>
        this.registry.isEmitted(id) &&
        this.registry.parentOf.get(id) === parent,
    );
    const predictedSet = new Set(predicted); // membership checks; `predicted` keeps the order
    for (const id of arrived ?? []) {
      if (!predictedSet.has(id)) {
        predicted.push(id);
        predictedSet.add(id);
      }
    }

    const receiverOrder =
      parent === null &&
      this.installedDependencies.size > 0 &&
      this.hasLiveForeignRoots()
        ? preserveReceiverRootOrder(actual, predicted)
        : actual;
    if (!arraysEqual(receiverOrder, predicted)) {
      records.push({
        op: OPS.REORDER,
        parent: parent === null ? 0 : this.registry.intern(parent),
        childIds: receiverOrder.map((id) => this.registry.intern(id)),
      });
    }
    this.registry.childOrder.set(parent, receiverOrder);
  }

  /**
   * DFS sweep under a freshly-arrived node (parents before children, children
   * in `getChildIds` order: `getDescendants` is not used so text subtrees can
   * be pruned wholesale, mirroring the bulk visit). Every serializable,
   * not-yet-interned descendant is emitted as an UPSERT and recorded as an
   * arrival under its parent so `reconcileChildOrder` absorbs it like any
   * other arrival.
   */
  private emitUninternedDescendants(
    parentId: string,
    records: RecordV2[],
    arrivals: DeltaArrivals,
    affectedParents: Set<string | null>,
  ): void {
    const childrenOf = (id: string) =>
      autoLayoutPaintOrder(this.graph.getNode(id), this.graph.getChildIds(id));
    visitSceneHierarchy(childrenOf(parentId), (childId, parent) => {
      const child = this.graph.getNode(childId);
      if (child === undefined) return;
      const wireParent = parent ?? parentId;
      if (!this.registry.isEmitted(childId)) {
        this.emitForeignDependency(child, records);
        records.push({ op: OPS.UPSERT, node: child, parentId: wireParent });
        arrivals.record(childId, wireParent);
        affectedParents.add(wireParent);
      }
      return childrenOf(childId);
    });
  }
}

function textLayoutFingerprint(node: BaseNode): string {
  const text = node.components.text;
  if (text === undefined) return '';
  return JSON.stringify({
    transform: node.components.transform,
    text: {
      ...text,
      doc: text.doc.toJSON(),
    },
    strokes: node.components.strokes,
  });
}

function textLayoutPayload(node: BaseNode): string {
  const text = node.components.text;
  if (text === undefined) return '';
  // Keep the original fingerprint's text/stroke key order and escaping. This
  // suffix joins the separately serialized transform without parsing content.
  return (
    ',' +
    JSON.stringify({
      text: { ...text, doc: text.doc.toJSON() },
      strokes: node.components.strokes,
    }).slice(1)
  );
}

/**
 * Wire kinds that are CONTAINERS: every {@link NodeType} whose typeConfig
 * `parenting.acceptsChildren` is `true`, mapped to its {@link KINDS_V2} wire
 * number. DERIVED once at module load from the engine's authoritative
 * `NODE_TYPES` list + the `getParentingConfigByType` accessor, NOT a
 * hand-maintained list, so a new container type is picked up automatically and
 * ONLY types that genuinely carry that config can ever appear here (`instance`,
 * a read-only wire kind that is not a `NodeType`, can never slip in). Membership
 * is O(1) at serialize time.
 */
