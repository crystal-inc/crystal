import { Assets, Texture } from 'pixi.js';

/**
 * Resolves an `ImagePaint`'s content hash to a PixiJS `Texture`, given a way to
 * fetch the raw bytes (the document's image registry, surfaced through
 * `CanvasStateProvider.getImage`). Loading is asynchronous (bytes → Blob →
 * object URL → `Assets.load`), so the first `get()` for a hash returns `null`
 * while the texture bakes; the caller draws a placeholder for that frame. When
 * the texture resolves, `requestRender()` wakes the render-on-demand loop so the
 * fill repaints.
 *
 * One cache instance is shared across all shapes (mirrors `GradientPatternCache`).
 * Entries are keyed by hash, so multiple nodes referencing the same image share
 * one GPU texture.
 */
export class ImageTextureCache {
  /** hash → resolved texture (only present once loading succeeded). */
  private textures = new Map<string, Texture>();
  /** hash → object URL handed to Assets (kept so we can revoke on clear). */
  private urls = new Map<string, string>();
  /** Hashes whose load is in flight or finished — gates duplicate loads. */
  private started = new Set<string>();

  /**
   * Return the texture for `hash` if it's ready, else `null`. On the first call
   * for an unseen hash, kicks off an async load from `getBytes(hash)`; when it
   * resolves, `requestRender()` is invoked so the now-ready texture paints.
   * Returns `null` (no load) when the bytes are unavailable.
   */
  getOrLoad(
    hash: string,
    getBytes: (hash: string) => Uint8Array | null,
    requestRender: () => void,
  ): Texture | null {
    const ready = this.textures.get(hash);
    if (ready) return ready;
    if (this.started.has(hash)) return null;

    const bytes = getBytes(hash);
    if (!bytes) return null;

    this.started.add(hash);
    // Copy into a standalone ArrayBuffer — the Yjs-stored Uint8Array may be a
    // view onto a larger buffer, and Blob would otherwise read past the slice.
    const copy = bytes.slice();
    const blob = new Blob([copy]);
    const url = URL.createObjectURL(blob);
    this.urls.set(hash, url);

    Assets.load(url)
      .then((texture: Texture) => {
        this.textures.set(hash, texture);
        requestRender();
      })
      .catch(() => {
        // Failed bake (corrupt/unsupported bytes): leave the hash "started" with
        // no texture so the placeholder keeps showing rather than retry-looping.
        URL.revokeObjectURL(url);
        this.urls.delete(hash);
      });

    return null;
  }

  /** Whether a texture for `hash` is loaded and ready to draw. */
  has(hash: string): boolean {
    return this.textures.has(hash);
  }

  get size(): number {
    return this.textures.size;
  }

  /** Drop every texture + revoke object URLs. Call on engine destroy. */
  clear(): void {
    for (const texture of this.textures.values()) {
      texture.destroy(true);
    }
    for (const url of this.urls.values()) {
      URL.revokeObjectURL(url);
    }
    this.textures.clear();
    this.urls.clear();
    this.started.clear();
  }
}
