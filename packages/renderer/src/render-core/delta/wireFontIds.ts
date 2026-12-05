import { fontTupleKey } from '@repo/engine/nodes';
import { createCacheScope } from '@repo/shared';

/**
 * The font numbering render-core resolves text spans with.
 *
 * Render-core keeps the faces it was handed (`register_font`) for as long as its
 * context lives — a bulk resets the NODE id space, never the font table. The
 * numbering those faces were registered under therefore belongs to the graph
 * binding that owns that render-core, not to the serializer of whichever page is
 * on screen: every page's serializer writes spans against these ids, the font
 * push channel registers bytes under them, and the text-metrics provider
 * measures with them. Sharing one numbering is what lets a page switch keep the
 * faces already resident and every measurement already taken.
 *
 * Owner: `RenderCoreGraphBinding` (one per render-core binding). Valid for the
 * binding's lifetime; a restored render-core context re-registers the same faces
 * under the same ids. Capacity: one entry per `(family, weight, italic)` tuple and
 * per unicode subset of one — bounded by the font registry's own cap over the
 * session. A serializer built without one (tests, standalone tools) owns a
 * private instance.
 */
export class WireFontIds {
  private readonly cacheScope = createCacheScope();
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

  constructor() {
    this.cacheScope.own(() => {
      this.nextFontId = 1;
      this.nextFontFaceId = 0x8000_0000;
    });
  }

  /** Intern a `{family,weight,italic}` tuple; the id never changes once assigned. */
  fontIdFor(family: string, weight: number, italic: boolean): number {
    const key = fontTupleKey(family, weight, italic);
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

  /** Synchronous read of the names assigned to this output's font ids. */
  readFontIds(): ReadonlyMap<string, number> {
    return this.fontIds;
  }

  dispose(): void {
    this.cacheScope.dispose();
  }
}
