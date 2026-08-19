import type { PluginClientStorage } from '../session/types';

/**
 * The R5 CLIENT-STORAGE capability (layer D, neutral). Wraps a host-injected
 * {@link KVPort} (R5b implements it over a per-plugin IndexedDB KV keyed by
 * `pluginId`) into the plugin-facing {@link PluginClientStorage} the FIGMA session
 * façade reads off `runtime.storage` (`figma.clientStorage.*`).
 *
 * PENPOT HAS NO clientStorage — the penpot façade NEVER constructs this capability;
 * reaching for `penpot.clientStorage` throws `Unimplemented('penpot.clientStorage')`
 * at the access site (never-silent, per Rule 2).
 *
 * The capability enforces figma's per-plugin per-value size cap: an over-cap
 * `setAsync` REJECTS with a typed {@link ClientStorageQuotaError} — never a silent
 * truncation or drop. NEUTRAL by construction — no `@repo/*` import.
 */

/** Figma's per-plugin clientStorage per-value cap (~1 MB). */
export const CLIENT_STORAGE_MAX_VALUE_BYTES = 1024 * 1024;

/** Thrown by `setAsync` when a value exceeds the per-value byte cap. Never-silent. */
export class ClientStorageQuotaError extends Error {
  readonly key: string;
  readonly byteLength: number;
  readonly limit: number;
  constructor(key: string, byteLength: number, limit: number) {
    super(`clientStorage value for "${key}" is ${byteLength} bytes, over the ${limit}-byte per-value cap`);
    this.key = key;
    this.byteLength = byteLength;
    this.limit = limit;
    this.name = 'ClientStorageQuotaError';
  }
}

/** The host KV port the clientStorage capability drives (R5b). */
export interface KVPort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  keys(): Promise<string[]>;
  delete(key: string): Promise<void>;
}

export interface CreateClientStorageOptions {
  /** Per-value byte cap; defaults to figma's {@link CLIENT_STORAGE_MAX_VALUE_BYTES}. */
  maxValueBytes?: number;
}

/**
 * UTF-8 byte length, computed rather than measured with `TextEncoder`.
 *
 * A plugin's main thread is not a browser. Figma's has no `TextEncoder`, and the
 * cost of assuming otherwise is not a failed quota check but a dead plugin:
 * constructing one at module scope threw `ReferenceError: 'TextEncoder' is not
 * defined` on import, before any plugin code ran, for every plugin this SDK
 * builds. Observed in Figma Desktop.
 *
 * Counting is exact, including the two cases worth stating: a surrogate PAIR is
 * one code point and four bytes, and a LONE surrogate is what `TextEncoder`
 * substitutes with U+FFFD, which is three. A test pins this against the real
 * `TextEncoder` so the two can never drift.
 */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const low = text.charCodeAt(index + 1);
      const paired = low >= 0xdc00 && low <= 0xdfff;
      bytes += paired ? 4 : 3;
      if (paired) index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** The serialized byte size of a value (JSON, UTF-8) — the surface the cap measures. */
function measureBytes(value: unknown): number {
  const json = JSON.stringify(value);
  return json === undefined ? 0 : utf8ByteLength(json);
}

/** Build the neutral {@link PluginClientStorage} over a {@link KVPort}. */
export function createClientStorage(port: KVPort, opts: CreateClientStorageOptions = {}): PluginClientStorage {
  const limit = opts.maxValueBytes ?? CLIENT_STORAGE_MAX_VALUE_BYTES;
  return {
    getAsync: (key) => port.get(key),
    async setAsync(key, value) {
      const size = measureBytes(value);
      if (size > limit) throw new ClientStorageQuotaError(key, size, limit);
      await port.set(key, value);
    },
    keysAsync: () => port.keys(),
    deleteAsync: (key) => port.delete(key),
  };
}
