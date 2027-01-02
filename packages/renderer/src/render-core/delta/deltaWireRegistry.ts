import { visitSceneHierarchy } from '@repo/engine/scene';
import type { TransformComponent } from '@repo/engine/nodes';
import {
  resolveProgramInputs,
  type ProgramEffect,
  type ProgramPaint,
} from '@repo/paint';
import type { AssetRegistry } from '../channels/assetRegistry';
import { createCacheScope } from '@repo/shared';
import type { ProgramDefinitionLookup } from '../../types';
import { WireFontIds } from './wireFontIds';
import { WireProgramIds } from './wireProgramIds';

/**
 * The wire id space + structure mirror the {@link DeltaSerializerV2} writes
 * against. Holds every string→u32 intern table the binary protocol speaks plus
 * the per-parent child-order mirror + parent-link map that the incremental /
 * overlay diff reconcile against. Extracted as the shared low-level ENABLER: the
 * section collectors, the buffer encoder, and the overlay diff all take this
 * registry as a param instead of reaching into serializer private state.
 *
 * Reset policy mirrors the original serializer exactly:
 * - `resetIdSpace()` (a bulk) clears the NODE id space + structure mirror.
 * - the asset / font / program / componentPropDef intern maps are NOT reset by
 *   a bulk: their identity (what `register_font` / `register_asset` /
 *   `register_program` / a componentProps reference key on) outlives the node
 *   id space.
 */
export class DeltaWireRegistry {
  private readonly onRetire: ((nodeId: string) => void) | undefined;
  private readonly cacheScope = createCacheScope();
  private readonly assets: AssetRegistry | null;
  /** The binding's font numbering, or a private one for a standalone serializer. */
  private readonly fonts: WireFontIds;
  /** The document's program definitions; `null` draws no program usage. */
  private readonly programs: ProgramDefinitionLookup | null;
  /** The binding's program numbering, or a private one for a standalone serializer. */
  private readonly programIds: WireProgramIds;

  constructor(
    onRetire?: (nodeId: string) => void,
    assets?: AssetRegistry,
    fonts?: WireFontIds,
    programs?: ProgramDefinitionLookup,
    programIds?: WireProgramIds,
  ) {
    this.onRetire = onRetire;
    this.assets = assets ?? null;
    const ownFonts = fonts === undefined;
    this.fonts = fonts ?? new WireFontIds();
    this.programs = programs ?? null;
    const ownProgramIds = programIds === undefined;
    this.programIds = programIds ?? new WireProgramIds();
    this.cacheScope.own(() => {
      this.writingAssetSources = null;
      this.writingProgramIds = undefined;
      this.programResolutions = null;
      this.nextInternId = 1;
      this.nextAssetId = 1;
      this.nextComponentPropDefId = 1;
      if (ownFonts) this.fonts.dispose();
      if (ownProgramIds) this.programIds.dispose();
    });
  }

  /**
   * Intern table mapping string node ids to compact u32 ids the binary
   * protocol speaks. Monotonic counter starting at 1: 0 is reserved for the
   * root / null parent. REMOVE retires an id (the number is NOT reused).
   */
  private readonly interned = this.cacheScope.map<string, number>();
  private nextInternId = 1;

  /**
   * `src → assetId` intern map for image sections. With an engine asset
   * registry the id is the registry's, shared by every page's serializer;
   * standalone it is monotonic from 1. NOT reset by a bulk: asset identity
   * outlives the node id space.
   */
  private readonly assetIds = this.cacheScope.map<string, number>();
  private nextAssetId = 1;
  private readonly nodeAssetSources = this.cacheScope.map<
    string,
    Set<string>
  >();
  // Canonical reverse index of live scene demand; node retirement and bulk reset
  // release it alongside nodeAssetSources. Resource-only lookups do not enter it.
  private readonly sceneAssetRefCounts = this.cacheScope.map<string, number>();
  private writingAssetSources: Set<string> | null = null;

  /**
   * Program ids each live node's wire record uses (resolved or not, so the
   * record can be re-encoded once its definition arrives or changes) and the
   * reverse index answering who uses a program. Released with the node's
   * record (retirement, bulk reset, re-record) like `nodeAssetSources`.
   */
  private readonly nodeProgramIds = this.cacheScope.map<string, Set<string>>();
  private readonly programUsers = this.cacheScope.map<string, Set<string>>();
  /**
   * Program ids the record being written uses: `undefined` outside a record,
   * `null` inside one that has used none yet (allocated on its first use).
   */
  private writingProgramIds: Set<string> | null | undefined = undefined;
  /**
   * Knobs resolved per usage object for one encode batch, so measuring, the
   * drawable check and writing a usage read its definition once. Call-local
   * scratch: installed by `withProgramResolutions`, dropped when it returns.
   */
  private programResolutions: Map<
    ProgramPaint | ProgramEffect,
    number[] | null
  > | null = null;

  private releaseNodeResources(nodeId: string): void {
    const previous = this.nodeAssetSources.get(nodeId);
    if (previous)
      for (const src of previous) {
        const count = this.sceneAssetRefCounts.get(src)! - 1;
        if (count === 0) this.sceneAssetRefCounts.delete(src);
        else this.sceneAssetRefCounts.set(src, count);
      }
    this.nodeAssetSources.delete(nodeId);
    const programs = this.nodeProgramIds.get(nodeId);
    if (programs)
      for (const programId of programs) {
        const users = this.programUsers.get(programId);
        users?.delete(nodeId);
        if (users?.size === 0) this.programUsers.delete(programId);
      }
    this.nodeProgramIds.delete(nodeId);
  }

  /** Live nodes whose last record repeats the paint of layers it does not own. */
  private readonly paintRepeaters = this.cacheScope.set<string>();

  recordRepeatedPaint(nodeId: string, repeats: boolean): void {
    if (repeats) this.paintRepeaters.add(nodeId);
    else this.paintRepeaters.delete(nodeId);
  }

  /**
   * Whether an instance's record repeats paint of the layers it draws. The
   * mirror draws those layers from their component, so a new fill there reaches
   * every instance by itself; only the fills and texts sent with the instance
   * lie on top of the source's.
   */
  repeatsPaint(nodeId: string): boolean {
    return this.paintRepeaters.has(nodeId);
  }

  /** Whether a live node's wire record uses an image or a program. */
  usesResources(nodeId: string): boolean {
    return (
      (this.nodeAssetSources.get(nodeId)?.size ?? 0) > 0 ||
      this.nodeProgramIds.has(nodeId)
    );
  }

  /**
   * Track the exact image and program references emitted by each live node's
   * wire record.
   */
  recordNodeResources<T>(nodeId: string, write: () => T): T {
    const sources = new Set<string>();
    const previousSources = this.writingAssetSources;
    const previousPrograms = this.writingProgramIds;
    this.writingAssetSources = sources;
    this.writingProgramIds = null;
    try {
      const result = write();
      // `write` may have allocated it (TypeScript cannot see the call do so).
      const programs = this.writingProgramIds as Set<string> | null;
      this.releaseNodeResources(nodeId);
      this.nodeAssetSources.set(nodeId, sources);
      for (const src of sources)
        this.sceneAssetRefCounts.set(
          src,
          (this.sceneAssetRefCounts.get(src) ?? 0) + 1,
        );
      if (programs) {
        this.nodeProgramIds.set(nodeId, programs);
        for (const programId of programs) {
          const users = this.programUsers.get(programId);
          if (users) users.add(nodeId);
          else this.programUsers.set(programId, new Set([nodeId]));
        }
      }
      return result;
    } finally {
      this.writingAssetSources = previousSources;
      this.writingProgramIds = previousPrograms;
    }
  }

  /**
   * The knob floats a program usage sends, flattened by its definition in
   * spec order (`resolveProgramInputs`, the one place knob values become
   * floats), or `null` when the document holds no definition for it: such a
   * usage draws nothing. While a record is written the use is recorded, so
   * the record is re-encoded when its definition arrives or changes.
   */
  programKnobs(usage: ProgramPaint | ProgramEffect): number[] | null {
    if (this.writingProgramIds !== undefined)
      (this.writingProgramIds ??= new Set()).add(usage.programId);
    const resolutions = this.programResolutions;
    if (resolutions?.has(usage)) return resolutions.get(usage)!;
    const definition = this.programs?.get(usage.programId);
    const knobs =
      definition === undefined
        ? null
        : resolveProgramInputs(definition, usage.inputs);
    resolutions?.set(usage, knobs);
    return knobs;
  }

  /**
   * Run one encode batch with each program usage resolved once: measuring and
   * writing a record read the same answer, even if a definition changes in
   * between. Nested calls share the outer batch's resolutions.
   */
  withProgramResolutions<T>(encode: () => T): T {
    if (this.programResolutions !== null) return encode();
    this.programResolutions = new Map();
    try {
      return encode();
    } finally {
      this.programResolutions = null;
    }
  }

  /**
   * The wire id of a program: the number render-core registers its
   * definition under. NOT reset by a bulk (see `WireProgramIds`).
   */
  programIdFor(programId: string): number {
    return this.programIds.programIdFor(programId);
  }

  /** Live nodes whose last wire record used any of these program ids. */
  programUserIds(programIds: readonly string[]): string[] {
    const users = new Set<string>();
    for (const programId of programIds)
      for (const nodeId of this.programUsers.get(programId) ?? [])
        users.add(nodeId);
    return [...users];
  }

  referencesAsset(src: string): boolean {
    if (this.writingAssetSources?.has(src)) return true;
    return this.sceneAssetRefCounts.has(src);
  }

  async awaitReferencedAssets(
    ensureReady?: (src: string) => Promise<boolean>,
    nodeIds?: ReadonlySet<string>,
  ): Promise<boolean> {
    const assets = this.assets;
    if (assets === null) return true;
    const sources = new Set(
      nodeIds === undefined
        ? [...this.nodeAssetSources.values()].flatMap((values) => [...values])
        : [...nodeIds].flatMap((id) => [
            ...(this.nodeAssetSources.get(id) ?? []),
          ]),
    );
    if (ensureReady) {
      const ready = await Promise.all([...sources].map(ensureReady));
      return ready.every(Boolean);
    }
    await Promise.all([...sources].map((src) => assets.ensureLoaded(src)));
    return [...sources].every((src) => assets.has(src));
  }

  /**
   * `componentPropertyDef.id` (string) → interned u32 for the componentProps
   * section (B.1a). BOTH sides of a property reference this: a variant-child's
   * `componentPropertyReferences` (def-ids it binds to) AND an instance's
   * `componentProperties` value keys, so the Rust reader can match a child's
   * `visible` ref against the instance's value by the same interned id. Like the
   * font / asset intern maps, monotonic from 1 and NOT reset by a bulk (property
   * identity outlives the node id space).
   */
  private readonly componentPropDefIds = this.cacheScope.map<string, number>();
  private nextComponentPropDefId = 1;

  /**
   * Mirror of the child order the Rust pool holds, per emitted parent (`null`
   * key = root). Drives both the REORDER diff (see `reconcileChildOrder`) and
   * the recursive intern retirement on REMOVE (the engine's cascading
   * `removeNode` surfaces only the container's id, so descendants are walked
   * through this map, fixing v1's accepted intern leak). Cleared on a bulk.
   */
  readonly childOrder = this.cacheScope.map<string | null, string[]>();

  /** Parent each emitted node was last serialized under (`null` = root).
   *  Cleared on a bulk. */
  readonly parentOf = this.cacheScope.map<string, string | null>();

  /** Wire-owned layout geometry that differs from the effective authored box.
   * Valid until that node's next record; bounded by live layout-projected ids.
   * Bulk/reset, subtree retirement and disposal clear it with the id space.
   * Ordinary roots retain no extra box and need no layout work on drag frames. */
  private readonly projectedTransforms = this.cacheScope.map<
    string,
    Readonly<TransformComponent>
  >();

  recordProjectedTransform(
    id: string,
    authored: Readonly<TransformComponent>,
    emitted: Readonly<TransformComponent>,
  ): void {
    if (authored === emitted) {
      if (this.projectedTransforms.size > 0)
        this.projectedTransforms.delete(id);
    } else {
      this.projectedTransforms.set(id, emitted);
    }
  }

  projectedTransform(id: string): Readonly<TransformComponent> | undefined {
    return this.projectedTransforms.get(id);
  }

  /** Ids a REMOVE retired, so a later intern can tell a RETURN from a debut. */
  private readonly retired = this.cacheScope.set<string>();

  /** Intern a node id, assigning a fresh monotonic u32 on first sight. */
  intern(nodeId: string): number {
    const existing = this.interned.get(nodeId);
    if (existing !== undefined) return existing;
    const id = this.nextInternId++;
    this.interned.set(nodeId, id);
    this.retired.delete(nodeId);
    return id;
  }

  /**
   * Whether this id was retired by a REMOVE and has not been interned since,
   * so it is about to come BACK under a different u32 than the one the mirror
   * last saw.
   *
   * Only a return matters. Interning is monotonic, so a node's first number is
   * nobody's stale reference; but a node that returns leaves every reference to
   * its old number pointing at nothing, and nothing else in the pass can tell.
   */
  wasRetired(nodeId: string): boolean {
    return this.retired.has(nodeId);
  }

  /**
   * Returns the interned u32 for a live node id, or `undefined` when the id
   * isn't interned (never seen, or retired by a REMOVE).
   */
  internedId(nodeId: string): number | undefined {
    return this.interned.get(nodeId);
  }

  /**
   * The live node ids these wire ids stand for; a retired or unknown one is absent.
   * One pass over the intern table, on demand: nothing is kept for it, so interning
   * (every node of every bulk) costs what it did.
   */
  nodeIdsOf(wireIds: ReadonlySet<number>): ReadonlyMap<number, string> {
    const found = new Map<number, string>();
    if (wireIds.size === 0) return found;
    for (const [nodeId, wireId] of this.interned) {
      if (!wireIds.has(wireId)) continue;
      found.set(wireId, nodeId);
      if (found.size === wireIds.size) break;
    }
    return found;
  }

  /** Whether a node id currently holds an interned u32 (not retired). */
  isInterned(nodeId: string): boolean {
    return this.interned.has(nodeId);
  }

  /**
   * Whether the mirror holds the node: an UPSERT placed it. Interning is not
   * that: a record referencing a node (an instance's variant) interns it.
   */
  isEmitted(nodeId: string): boolean {
    return this.parentOf.has(nodeId);
  }

  /**
   * Intern an image src, assigning a fresh monotonic asset id on first sight.
   * On first sight ALSO kicks off the asset's byte load (fire-and-forget,
   * coalesced + idempotent in the registry) so the bytes land on the SEPARATE
   * asset channel: the wire carries only this id. The engine's `installAssetPush`
   * forwards the registered bytes under `resolveAssetId(src)` (== this id), and
   * re-paints off the placeholder when they arrive. Standalone callers (tests)
   * that never wire the push simply never have a registered asset: the load is
   * best-effort and never throws into the serialize path.
   */
  assetIdFor(src: string): number {
    const firstSceneReference =
      this.writingAssetSources !== null && !this.referencesAsset(src);
    this.writingAssetSources?.add(src);
    let id = this.assetIds.get(src);
    if (id === undefined) {
      id = this.assets?.assetIdFor(src) ?? this.nextAssetId++;
      this.assetIds.set(src, id);
      void this.assets?.ensureLoaded(src);
    }
    // A cached animation source may have been skipped before this page had any
    // scene references. Publish once at its first scene use, after recording
    // demand and assigning the ID. The channel deduplicates an already-pushed
    // registration. Resource-only ID lookups never create scene demand.
    if (firstSceneReference) {
      const bytes = this.assets?.get(src);
      if (bytes) this.assets?.register(src, bytes);
    }
    return id;
  }

  /**
   * The wire fontId of a `{family,weight,italic}` tuple. NOT reset by a bulk:
   * font identity (what `register_font` keys on) belongs to the render-core
   * binding and outlives every page's node id space (see `WireFontIds`).
   */
  fontIdFor(family: string, weight: number, italic: boolean): number {
    return this.fonts.fontIdFor(family, weight, italic);
  }

  /**
   * Resolve the physical face id for one loaded binary. A canonical/full binary
   * reuses the logical family id; tagged unicode subsets get their own stable id.
   */
  fontFaceIdFor(
    family: string,
    weight: number,
    italic: boolean,
    subsetTag?: string,
  ): number {
    return this.fonts.fontFaceIdFor(family, weight, italic, subsetTag);
  }

  /**
   * Intern a component-property `def.id` string, assigning a fresh monotonic u32
   * on first sight (B.1a). Used for BOTH a child's `componentPropertyReferences`
   * and an instance's `componentProperties` value keys, so a `visible` ref and
   * the instance value it resolves against carry the SAME interned id on the
   * wire. Like `fontIdFor`, NOT reset by a bulk.
   */
  componentPropDefIdFor(defId: string): number {
    const existing = this.componentPropDefIds.get(defId);
    if (existing !== undefined) return existing;
    const id = this.nextComponentPropDefId++;
    this.componentPropDefIds.set(defId, id);
    return id;
  }

  /**
   * Bulk reset: re-establish the NODE id space + structure mirror from scratch.
   * The asset / font / program / componentPropDef intern maps are deliberately NOT cleared
   * (their identity outlives the node id space).
   */
  resetIdSpace(): void {
    this.nodeAssetSources.clear();
    this.sceneAssetRefCounts.clear();
    this.nodeProgramIds.clear();
    this.programUsers.clear();
    this.projectedTransforms.clear();
    this.paintRepeaters.clear();
    this.interned.clear();
    this.nextInternId = 1;
    this.childOrder.clear();
    this.parentOf.clear();
    // A bulk re-emits every node anyway, so nothing is owed a re-emission for a
    // number that changed inside it, and every retired id is forgotten with the
    // id space it belonged to.
    this.retired.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }

  /**
   * Recursively retire a removed subtree's intern entries + order mirror,
   * exactly the nodes the reader's REMOVE cascades over.
   *
   * The reader removes the children it holds WHEN the REMOVE arrives, and an
   * UPSERT earlier in the same batch may already have moved one of them to
   * another parent. `childOrder` is the order as of the last reconcile, so it
   * still lists that child; `parentOf` is updated as each record is emitted.
   * A listed child whose recorded parent is no longer this node has left the
   * subtree on the reader and survives the REMOVE, so it keeps its id.
   */
  retireSubtree(
    nodeId: string,
    reason: 'removed' | 'unreferenced' = 'removed',
  ): void {
    visitSceneHierarchy(
      [nodeId],
      (id) => {
        this.releaseNodeResources(id);
        this.projectedTransforms.delete(id);
        this.paintRepeaters.delete(id);
        return this.childOrder
          .get(id)
          ?.filter((child) => this.parentOf.get(child) === id);
      },
      (id) => {
        this.childOrder.delete(id);
        if (this.interned.delete(id)) {
          // A last-use retirement has no remaining wire reference to repair
          // on return. No authored deletion tombstone is needed for it.
          if (reason === 'removed') this.retired.add(id);
          this.onRetire?.(id);
        }
        this.parentOf.delete(id);
      },
    );
  }
}

/** Append `value` to the array at `key`, creating the array on first use. */
export function appendTo<K>(
  map: Map<K, string[]>,
  key: K,
  value: string,
): void {
  const list = map.get(key);
  if (list !== undefined) list.push(value);
  else map.set(key, [value]);
}

export function arraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Compose desired authored paint order with roots already emitted outside
 * the authored scene. The caller supplies its live predicted receiver list,
 * after REMOVE/reparent filtering. No derived state survives this call.
 * Receiver-only roots keep their slots and relative order where possible. */
export function preserveReceiverRootOrder(
  authoredOrder: string[],
  predictedOrder: readonly string[],
): string[] {
  const authoredIds = new Set(authoredOrder);
  if (predictedOrder.every((id) => authoredIds.has(id))) return authoredOrder;
  const receiverOrder: string[] = [];
  let nextAuthored = 0;
  for (const id of predictedOrder) {
    if (!authoredIds.has(id)) receiverOrder.push(id);
    else if (nextAuthored < authoredOrder.length)
      receiverOrder.push(authoredOrder[nextAuthored++]!);
  }
  while (nextAuthored < authoredOrder.length)
    receiverOrder.push(authoredOrder[nextAuthored++]!);
  return receiverOrder;
}
