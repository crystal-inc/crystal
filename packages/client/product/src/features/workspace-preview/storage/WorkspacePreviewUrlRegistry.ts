import type {
  ThumbnailReference,
  WorkspacePreviewAsset,
} from '@repo/workspace';

interface WorkspacePreviewUrlRegistryOptions {
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

interface ObjectUrlEntry {
  url: string;
  consumers: Set<string>;
}

/**
 * Gives local immutable preview assets stable browser URLs while each query
 * cache entry owns a reference. Remote HTTPS preview references remain URLs.
 */
export class WorkspacePreviewUrlRegistry {
  private readonly createObjectUrl: (blob: Blob) => string;
  private readonly revokeObjectUrl: (url: string) => void;
  private destroyed = false;
  private readonly entries = new Map<ThumbnailReference, ObjectUrlEntry>();
  private readonly consumerReferences = new Map<string, ThumbnailReference>();

  constructor(options: WorkspacePreviewUrlRegistryOptions = {}) {
    this.createObjectUrl = options.createObjectUrl ?? URL.createObjectURL;
    this.revokeObjectUrl = options.revokeObjectUrl ?? URL.revokeObjectURL;
  }

  resolve(
    reference: ThumbnailReference,
    asset: WorkspacePreviewAsset | null,
    consumer: string,
  ): string | null {
    if (this.destroyed) return null;
    const current = this.consumerReferences.get(consumer);
    if (current === reference) {
      // A remote reference IS the URL; a local one is only ever usable through
      // its object URL, so a missing entry means "no image", never the raw
      // `local-workspace-preview:…` handle.
      return isHttpsReference(reference)
        ? reference
        : (this.entries.get(reference)?.url ?? null);
    }
    if (current) this.release(consumer);

    this.consumerReferences.set(consumer, reference);
    if (isHttpsReference(reference)) return reference;
    if (!asset) {
      this.consumerReferences.delete(consumer);
      return null;
    }

    let entry = this.entries.get(reference);
    if (!entry) {
      entry = {
        url: this.createObjectUrl(
          new Blob([Uint8Array.from(asset.bytes)], { type: asset.mimeType }),
        ),
        consumers: new Set(),
      };
      this.entries.set(reference, entry);
    }
    entry.consumers.add(consumer);
    return entry.url;
  }

  release(consumer: string): void {
    const reference = this.consumerReferences.get(consumer);
    if (!reference) return;
    this.consumerReferences.delete(consumer);
    const entry = this.entries.get(reference);
    if (!entry) return;
    entry.consumers.delete(consumer);
    if (entry.consumers.size > 0) return;
    this.entries.delete(reference);
    this.revokeObjectUrl(entry.url);
  }

  destroy(): void {
    this.destroyed = true;
    for (const entry of this.entries.values()) this.revokeObjectUrl(entry.url);
    this.entries.clear();
    this.consumerReferences.clear();
  }
}

function isHttpsReference(reference: ThumbnailReference): boolean {
  return reference.startsWith('https:');
}
