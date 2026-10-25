import type { WorkspaceDoc } from '@repo/workspace';
import { createCacheScope, type CacheScope } from '@repo/shared';
import type { HtmlExportAssetCache } from '@/features/html-export/createHtmlExportResources';

export const FOCUS_ASSET_IMAGE_CAPACITY = 128;
export const FOCUS_ASSET_FONT_CAPACITY = 64;

/**
 * Encoded images and fonts the Focus twin reuses across its re-serializations.
 *
 * - **Owner:** the `WorkspaceDoc` — a weak key, so an entry is released with
 *   its document; each entry owns one cache scope.
 * - **Validity:** images are keyed by content hash / inline data URL, so an
 *   entry is valid for the document's lifetime. Fonts are keyed by
 *   `fontTupleKey` and re-resolved per Focus session (`beginFocusAssetSession`
 *   clears them) because a document font added later must win over the catalog
 *   source cached before it. Misses are never stored, so a font or image that
 *   arrives later is picked up.
 * - **Capacity:** {@link FOCUS_ASSET_IMAGE_CAPACITY} images and
 *   {@link FOCUS_ASSET_FONT_CAPACITY} font tuples, oldest insertion evicted.
 */
const caches = new WeakMap<
  WorkspaceDoc,
  { readonly scope: CacheScope; readonly cache: HtmlExportAssetCache }
>();

export function focusAssetCache(doc: WorkspaceDoc): HtmlExportAssetCache {
  let entry = caches.get(doc);
  if (!entry) {
    const scope = createCacheScope();
    entry = {
      scope,
      cache: {
        images: scope.boundedMap(FOCUS_ASSET_IMAGE_CAPACITY),
        imageSizes: scope.boundedMap(FOCUS_ASSET_IMAGE_CAPACITY),
        fonts: scope.boundedMap(FOCUS_ASSET_FONT_CAPACITY),
      },
    };
    caches.set(doc, entry);
  }
  return entry.cache;
}

/** A new Focus session re-resolves fonts; images stay valid. */
export function beginFocusAssetSession(doc: WorkspaceDoc): void {
  focusAssetCache(doc).fonts.clear();
}
