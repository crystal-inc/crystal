import { utf8ByteLength } from '@crystal/plugin-runtime';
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
 * The serialized byte size of a value (JSON, UTF-8) — the surface the cap measures.
 *
 * Counted, never encoded: a plugin's main thread is not a browser and Figma's has
 * no `TextEncoder`. {@link utf8ByteLength} lives in `@crystal/plugin-runtime`, which
 * needs the same arithmetic for the plugin-data and RPC-id quotas; one
 * implementation, pinned against the real `TextEncoder` where it is defined.
 */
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
