import type { PluginImage, PluginImageHandle } from '../session/types';

/**
 * The R5 IMAGE capability (layer D, neutral). Wraps a host-injected
 * {@link ImageRegistryPort} (R5b implements it over the crystal doc image registry,
 * `WorkspaceDoc.addImage` / `getImage` + the content-hash fn) into the plugin-facing
 * {@link PluginImage} the figma / penpot session façades read off `runtime.image`.
 *
 * `create` is ASYNC — the crystal registry is content-addressed and hashes/writes
 * asynchronously, so the hash comes back off the port (figma's `createImage` is
 * sync; a figma plugin must `await`). `getByHash` returns a LAZY handle whose
 * `getBytesAsync()` hits the port on demand and resolves `null` for an unknown hash.
 *
 * NEUTRAL by construction — no `@repo/*` import.
 */

/** The host port the image capability drives (R5b) — a content-addressed byte store. */
export interface ImageRegistryPort {
  add(bytes: Uint8Array): Promise<{ hash: string }>;
  get(hash: string): Promise<Uint8Array | null>;
}

/** Build the neutral {@link PluginImage} over an {@link ImageRegistryPort}. */
export function createImage(port: ImageRegistryPort): PluginImage {
  const handle = (hash: string): PluginImageHandle => ({
    hash,
    getBytesAsync: () => port.get(hash),
  });
  return {
    async create(bytes) {
      const { hash } = await port.add(bytes);
      return handle(hash);
    },
    getByHash(hash) {
      return handle(hash);
    },
  };
}
