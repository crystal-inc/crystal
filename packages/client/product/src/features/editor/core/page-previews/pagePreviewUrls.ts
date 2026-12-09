import { createCacheScope } from '@repo/shared';
import type { PagePreviewReader, PagePreviewRecord } from '@repo/workspace';

/** The object URLs of one file's page pictures. */
export interface PagePreviewUrls {
  /**
   * The URL of the record's picture, read once per fingerprint; `null` when
   * the picture cannot be read (the read failed or found nothing) or the URLs
   * were cleared meanwhile. Never rejects.
   */
  load(record: PagePreviewRecord): Promise<string | null>;
  /** Revokes the URL of every page not listed. */
  retain(pageIds: ReadonlySet<string>): void;
  dispose(): void;
}

interface PagePreviewUrl {
  readonly fingerprint: string;
  readonly url: string;
}

/**
 * Owner: the page previews of one open document. Valid while a page's record
 * keeps its fingerprint — a new one replaces (and revokes) the URL. Capacity:
 * the document's pages, pruned by `retain` after every listing.
 */
export function createPagePreviewUrls(
  reader: Pick<PagePreviewReader, 'readAsset'>,
): PagePreviewUrls {
  const scope = createCacheScope();
  const urls = scope.map<string, PagePreviewUrl>();
  // The fingerprint each page was last asked for, so a slow read of an older
  // picture never replaces a newer one.
  const wanted = scope.map<string, string>();
  // Registered after the map, so it runs first and still sees every URL.
  scope.own(() => {
    for (const entry of urls.values()) URL.revokeObjectURL(entry.url);
  });

  return {
    async load(record) {
      wanted.set(record.pageId, record.fingerprint);
      const known = urls.get(record.pageId);
      if (known?.fingerprint === record.fingerprint) return known.url;
      const token = scope.capture();
      // One picture that cannot be read is that page's placeholder, never a
      // failure of the whole listing.
      const asset = await reader
        .readAsset(record.reference)
        .catch((error: unknown) => {
          console.warn(
            `Could not read the preview of page ${record.pageId}`,
            error,
          );
          return null;
        });
      if (
        !asset ||
        !scope.isCurrent(token) ||
        wanted.get(record.pageId) !== record.fingerprint
      )
        return null;
      const settled = urls.get(record.pageId);
      if (settled?.fingerprint === record.fingerprint) return settled.url;
      if (settled) URL.revokeObjectURL(settled.url);
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(asset.bytes)], { type: asset.mimeType }),
      );
      urls.set(record.pageId, { fingerprint: record.fingerprint, url });
      return url;
    },
    retain(pageIds) {
      for (const [pageId, entry] of urls) {
        if (pageIds.has(pageId)) continue;
        URL.revokeObjectURL(entry.url);
        urls.delete(pageId);
      }
      for (const pageId of wanted.keys())
        if (!pageIds.has(pageId)) wanted.delete(pageId);
    },
    dispose: () => scope.dispose(),
  };
}
