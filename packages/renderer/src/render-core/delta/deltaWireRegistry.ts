import type { TransformComponent } from '@repo/engine/nodes';
import type { AssetRegistry } from '../channels/assetRegistry';
import { createCacheScope } from '@repo/shared';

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
 * - the asset / font / componentPropDef intern maps are NOT reset by a bulk —
 *   their identity (what `register_font` / `register_asset` / a componentProps
 *   reference key on) outlives the node id space.
 */
export class DeltaWireRegistry {
  private readonly onRetire: ((nodeId: string) => void) | undefined;
  private readonly cacheScope = createCacheScope();
  private readonly assets: AssetRegistry | null;

  constructor(onRetire?: (nodeId: string) => void, assets?: AssetRegistry) {
    this.onRetire = onRetire;
    this.assets = assets ?? null;
    this.cacheScope.own(() => {
      this.writingAssetSources = null;
      this.nextInternId = 1;
      this.nextAssetId = 1;
      this.nextFontId = 1;
      this.nextFontFaceId = 0x8000_0000;
      this.nextComponentPropDefId = 1;
    });
  }

  /**
   * Intern table mapping string node ids to compact u32 ids the binary
   * protocol speaks. Monotonic counter starting at 1 — 0 is reserved for the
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

  private releaseNodeAssets(nodeId: string): void {
    const previous = this.nodeAssetSources.get(nodeId);
    if (previous)
      for (const src of previous) {
        const count = this.sceneAssetRefCounts.get(src)! - 1;
        if (count === 0) this.sceneAssetRefCounts.delete(src);
        else this.sceneAssetRefCounts.set(src, count);
      }
    this.nodeAssetSources.delete(nodeId);
  }

  /** Track the exact image references emitted by each live node's wire record. */
  recordNodeAssets<T>(nodeId: string, write: () => T): T {
    const sources = new Set<string>();
    const previous = this.writingAssetSources;
    this.writingAssetSources = sources;
    try {
      const result = write();
      this.releaseNodeAssets(nodeId);
      this.nodeAssetSources.set(nodeId, sources);
      for (const src of sources)
        this.sceneAssetRefCounts.set(
          src,
          (this.sceneAssetRefCounts.get(src) ?? 0) + 1,
        );
      return result;
    } finally {
      this.writingAssetSources = previous;
    }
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
   * `{family,weight,italic}` → fontId intern map for text spans (monotonic from
   * 1). The fontId is the key `register_font` (A.4) keys its loaded face on, so
   * — like `assetIds` — font identity outlives the node id space and is NOT
   * reset by a bulk.
   */
  private readonly fontIds = this.cacheScope.map<string, number>();
  private nextFontId = 1;

  /**
   * Physical subset-face ids. These never appear in scene deltas; they only
   * distinguish the byte buffers attached to one logical `fontId`. The high
   * half of u32 is reserved for them so a subset id can never accidentally
   * equal its logical family id (canonical faces deliberately use that equality).
   */
  private readonly fontFaceIds = this.cacheScope.map<string, number>();
  private nextFontFaceId = 0x8000_0000;

  /**
   * `componentPropertyDef.id` (string) → interned u32 for the componentProps
   * section (B.1a). BOTH sides of a property reference this: a variant-child's
   * `componentPropertyReferences` (def-ids it binds to) AND an instance's
   * `componentProperties` value keys — so the Rust reader can match a child's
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
   * through this map — fixing v1's accepted intern leak). Cleared on a bulk.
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
   * Whether this id was retired by a REMOVE and has not been interned since —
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

  /** Whether a node id currently holds an interned u32 (not retired). */
  isInterned(nodeId: string): boolean {
    return this.interned.has(nodeId);
  }

  /**
   * Intern an image src, assigning a fresh monotonic asset id on first sight.
   * On first sight ALSO kicks off the asset's byte load (fire-and-forget,
   * coalesced + idempotent in the registry) so the bytes land on the SEPARATE
   * asset channel — the wire carries only this id. The engine's `installAssetPush`
   * forwards the registered bytes under `resolveAssetId(src)` (== this id), and
   * re-paints off the placeholder when they arrive. Standalone callers (tests)
   * that never wire the push simply never have a registered asset — the load is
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
   * Intern a `{family,weight,italic}` font tuple, assigning a fresh monotonic
   * fontId on first sight. Like `assetIdFor`, NOT reset by a bulk — font
   * identity (what `register_font` keys on) outlives the node id space.
   */
  fontIdFor(family: string, weight: number, italic: boolean): number {
    const key = `${family}|${weight}|${italic ? 1 : 0}`;
    const existing = this.fontIds.get(key);
    if (existing !== undefined) return existing;
    const id = this.nextFontId++;
    this.fontIds.set(key, id);
    return id;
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
    const familyId = this.fontIdFor(family, weight, italic);
    if (subsetTag === undefined) return familyId;
    const key = `${family}|${weight}|${italic ? 1 : 0}|${subsetTag}`;
    const existing = this.fontFaceIds.get(key);
    if (existing !== undefined) return existing;
    const id = this.nextFontFaceId++;
    this.fontFaceIds.set(key, id);
    return id;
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
   * The asset / font / componentPropDef intern maps are deliberately NOT cleared
   * (their identity outlives the node id space).
   */
  resetIdSpace(): void {
    this.nodeAssetSources.clear();
    this.sceneAssetRefCounts.clear();
    this.projectedTransforms.clear();
    this.interned.clear();
    this.nextInternId = 1;
    this.childOrder.clear();
    this.parentOf.clear();
    // A bulk re-emits every node anyway, so nothing is owed a re-emission for a
    // number that changed inside it — and every retired id is forgotten with the
    // id space it belonged to.
    this.retired.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }

  /**
   * Recursively retire a removed subtree's intern entries + order mirror —
   * exactly the nodes the reader's REMOVE cascades over.
   *
   * The reader removes the children it holds WHEN the REMOVE arrives, and an
   * UPSERT earlier in the same batch may already have moved one of them to
   * another parent. `childOrder` is the order as of the last reconcile, so it
   * still lists that child; `parentOf` is updated as each record is emitted.
   * A listed child whose recorded parent is no longer this node has left the
   * subtree on the reader and survives the REMOVE, so it keeps its id.
   */
  retireSubtree(nodeId: string): void {
    this.releaseNodeAssets(nodeId);
    this.projectedTransforms.delete(nodeId);
    const children = this.childOrder.get(nodeId);
    if (children !== undefined) {
      for (const childId of [...children]) {
        if (this.parentOf.get(childId) !== nodeId) continue;
        this.retireSubtree(childId);
      }
    }
    this.childOrder.delete(nodeId);
    if (this.interned.delete(nodeId)) {
      this.retired.add(nodeId);
      this.onRetire?.(nodeId);
    }
    this.parentOf.delete(nodeId);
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
