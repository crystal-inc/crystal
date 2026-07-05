// packages/renderer/src/render-core/assetRegistry.ts
/**
 * The render-core IMAGE-ASSET byte registry — the analog of the harfbuzz font
 * registry (`shapes/text/harfbuzzjs/fontRegistry.ts`) for the asset channel.
 *
 * The scene delta carries only an interned `assetId` per image node (the
 * serializer's `assetIdFor(src)`); the actual encoded PNG/JPEG bytes cross over
 * a SEPARATE channel (`register_asset`), exactly like font TTFs. This registry
 * holds `src → bytes`, fires `onAssetRegistered` when bytes land, and exposes
 * `getAllRegisteredAssets()` for the initial push — the same surface
 * `RenderCoreCanvasEngine.installAssetPush` drives off (mirroring `installFontPush`
 * over the font registry).
 *
 * Keying is by the image node's `src` string — the SAME value the serializer
 * interns — so a registered asset resolves to its wire id via
 * `serializer.resolveAssetId(src)`. `ensureAssetLoaded(src)` is the producer:
 * it decodes a `data:` URL inline (no network) or fetches a remote/object URL
 * exactly once (concurrent calls coalesced), then registers the bytes.
 *
 * Module-level singleton, like the font registry. Tests call
 * `clearAssetRegistry()` (or `vi.resetModules()`) between cases.
 */

export interface RegisteredAsset {
  /** The image node's `src` string — the serializer's intern key (`assetIdFor`). */
  src: string;
  /** The encoded image bytes (PNG/JPEG/…) the core decodes lazily at first paint. */
  bytes: Uint8Array;
}

// src → bytes. Module-wide; process-lifetime (assets outlive a page switch,
// matching the serializer's asset intern map which is NOT reset by a bulk).
const registry = new Map<string, Uint8Array>();

const registrationListeners = new Set<(entry: RegisteredAsset) => void>();

/**
 * In-flight loads keyed by `src`, so two concurrent `ensureAssetLoaded(src)`
 * calls (e.g. the same image used by two nodes) share ONE fetch/decode.
 */
const inFlight = new Map<string, Promise<void>>();

/**
 * Register an asset's encoded bytes under `src`. Re-registering a src REPLACES
 * the bytes and re-fires `onAssetRegistered` (stale-asset recovery — e.g. the
 * src's content changed). Listeners are notified synchronously after the store
 * update so a push installed via `onAssetRegistered` sees the new entry.
 */
export function registerAsset(src: string, bytes: Uint8Array): void {
  registry.set(src, bytes);
  const entry: RegisteredAsset = { src, bytes };
  for (const listener of registrationListeners) {
    try {
      listener(entry);
    } catch (e) {
      console.warn('assetRegistry registration listener threw', e);
    }
  }
}

/**
 * Subscribe to per-asset registration events. Fires AFTER each `registerAsset`
 * with the new entry. Used by the render-core engine's asset push to forward
 * newly-loaded bytes to the core (and re-paint off the placeholder).
 */
export function onAssetRegistered(listener: (entry: RegisteredAsset) => void): () => void {
  registrationListeners.add(listener);
  return () => {
    registrationListeners.delete(listener);
  };
}

/** Every registered asset (src + bytes) — the initial-push source. */
export function getAllRegisteredAssets(): readonly RegisteredAsset[] {
  const out: RegisteredAsset[] = [];
  for (const [src, bytes] of registry) out.push({ src, bytes });
  return out;
}

/** True when bytes for `src` are already registered. */
export function hasAsset(src: string): boolean {
  return registry.has(src);
}

/**
 * Load (fetch/decode) the encoded bytes for `src` and register them, exactly
 * ONCE per src. A `data:` URL is decoded inline (no network); any other URL
 * (http(s), blob:, object URL) is fetched. Concurrent calls for the same src
 * share one in-flight promise. A failed load is swallowed (the node keeps its
 * placeholder) — this is best-effort, never throwing into the render loop.
 *
 * No-op when the src is empty or already registered.
 */
export async function ensureAssetLoaded(src: string): Promise<void> {
  if (!src || registry.has(src)) return;
  const pending = inFlight.get(src);
  if (pending) return pending;

  const work = (async (): Promise<void> => {
    try {
      const bytes = await loadBytes(src);
      if (bytes) registerAsset(src, bytes);
    } catch (e) {
      console.warn('assetRegistry: failed to load asset bytes', src, e);
    } finally {
      inFlight.delete(src);
    }
  })();

  inFlight.set(src, work);
  return work;
}

/** Drop every registered asset + in-flight load. Tests + workspace teardown. */
export function clearAssetRegistry(): void {
  registry.clear();
  inFlight.clear();
}

// ---------- internals ----------

/** Decode a `data:` URL or fetch a remote/object URL into raw bytes. */
async function loadBytes(src: string): Promise<Uint8Array | null> {
  if (src.startsWith('data:')) return decodeDataUrl(src);
  const res = await fetch(src);
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Decode the body of a `data:image/...;base64,...` (or non-base64 percent-encoded)
 * URL into bytes. Returns null on a malformed URL.
 */
function decodeDataUrl(src: string): Uint8Array | null {
  const comma = src.indexOf(',');
  if (comma === -1) return null;
  const meta = src.slice(5, comma); // after "data:"
  const body = src.slice(comma + 1);
  if (meta.includes('base64')) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  // Non-base64 data URL — percent-decoded text body (rare for images).
  const decoded = decodeURIComponent(body);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}
