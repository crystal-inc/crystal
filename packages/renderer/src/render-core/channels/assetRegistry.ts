import { createCacheScope, decodeDataUrl } from '@repo/shared';

export interface RegisteredAsset {
  /** The image node's `src` string — the serializer's intern key (`assetIdFor`). */
  src: string;
  /** The encoded image bytes (PNG/JPEG/…) the core decodes lazily at first paint. */
  bytes: Uint8Array;
}

/**
 * Bytes for an asset key. A document image may have to be fetched, so the
 * answer can arrive later; a late `register` re-pushes and redraws.
 */
export type AssetByteResolver = (
  key: string,
) => Uint8Array | null | Promise<Uint8Array | null>;

/**
 * Encoded image bytes owned by one render engine.
 *
 * The registry deliberately outlives page switches because the engine's wire
 * asset ids and native resource pool do too. It does not outlive the engine:
 * `dispose()` releases bytes, listeners and pending-load identities together,
 * so opening more workspaces cannot retain every image seen by this process.
 */
export class AssetRegistry {
  private readonly cacheScope = createCacheScope();
  private readonly entries = this.cacheScope.map<string, Uint8Array>();
  private readonly registrationListeners =
    this.cacheScope.set<(entry: RegisteredAsset) => void>();
  private readonly inFlight = this.cacheScope.map<string, Promise<void>>();
  /** `src → wire assetId`, monotonic from 1 and stable for the engine's life. */
  private readonly assetIds = this.cacheScope.map<string, number>();
  private nextAssetId = 1;
  private readonly resolveBytes: AssetByteResolver | null;

  constructor(resolveBytes: AssetByteResolver | null = null) {
    this.resolveBytes = resolveBytes;
  }

  /**
   * The wire asset id for `src`. Owned here rather than by a page's serializer
   * so every page of the engine names one image with one id, and bitmaps the
   * core already holds keep answering it after a page switch.
   */
  assetIdFor(src: string): number {
    const existing = this.assetIds.get(src);
    if (existing !== undefined) return existing;
    const id = this.nextAssetId++;
    this.assetIds.set(src, id);
    return id;
  }

  /** Register or replace bytes and notify the engine's resource push channel. */
  register(src: string, bytes: Uint8Array): void {
    if (this.cacheScope.disposed) return;
    this.entries.set(src, bytes);
    const entry: RegisteredAsset = { src, bytes };
    for (const listener of this.registrationListeners) {
      try {
        listener(entry);
      } catch (error) {
        console.warn('AssetRegistry registration listener threw', error);
      }
    }
  }

  /** Subscribe to bytes registered after the initial resource push. */
  subscribe(listener: (entry: RegisteredAsset) => void): () => void {
    if (this.cacheScope.disposed) return () => undefined;
    this.registrationListeners.add(listener);
    return () => this.registrationListeners.delete(listener);
  }

  /** Snapshot every loaded entry for initial push or context restoration. */
  all(): readonly RegisteredAsset[] {
    const out: RegisteredAsset[] = [];
    for (const [src, bytes] of this.entries) out.push({ src, bytes });
    return out;
  }

  get(src: string): Uint8Array | undefined {
    return this.entries.get(src);
  }

  has(src: string): boolean {
    return this.entries.has(src);
  }

  /**
   * Resolve encoded bytes once per source. Concurrent callers share one load.
   * A clear/dispose token prevents a late fetch from repopulating a retired
   * engine, and the identity check prevents its `finally` from deleting a newer
   * load for the same source.
   */
  async ensureLoaded(src: string): Promise<void> {
    if (!src || this.cacheScope.disposed || this.entries.has(src)) return;
    const pending = this.inFlight.get(src);
    if (pending) return pending;

    const generation = this.cacheScope.capture();
    const work = this.loadBytes(src)
      .then((bytes) => {
        if (bytes && this.cacheScope.isCurrent(generation))
          this.register(src, bytes);
      })
      .catch((error: unknown) => {
        if (this.cacheScope.isCurrent(generation)) {
          console.warn('AssetRegistry failed to load asset bytes', src, error);
        }
      });

    this.inFlight.set(src, work);
    try {
      await work;
    } finally {
      if (this.inFlight.get(src) === work) this.inFlight.delete(src);
    }
  }

  dispose(): void {
    this.cacheScope.dispose();
  }

  private async loadBytes(src: string): Promise<Uint8Array | null> {
    const answer = this.resolveBytes?.(src) ?? null;
    const resolved = answer instanceof Promise ? await answer : answer;
    if (resolved) return resolved;
    if (src.startsWith('data:')) {
      const result = decodeDataUrl(src);
      return result.ok ? result.bytes : null;
    }
    // A bare content key the resolver could not answer is not a URL: fetching
    // it would request a path relative to the page, which an SPA answers 200.
    if (!/^(?:https?|blob):/i.test(src)) return null;
    const response = await fetch(src);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  }
}
