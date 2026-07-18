import type { WorkspaceDoc } from '@repo/workspace';
import type { ImageRegistryPort } from '@glaze/universal-plugin/session';
import { computeImageHash } from '@repo/shared';

/**
 * The apps/web IMAGE port (R5b): the SDK's neutral `createImage` capability
 * drives this over the `WorkspaceDoc` content-addressed image registry
 * (`addImage(hash, bytes)` / `getImage(hash)`). `figma.createImage(bytes)` →
 * `runtime.image.create` → `add`; `figma.getImageByHash(hash).getBytesAsync()`
 * → `get`.
 *
 * `WorkspaceDoc.addImage` is CALLER-computed-hash by contract; the hash comes
 * from {@link computeImageHash} (same digest the render agent uses), so identical
 * bytes always map to the same registry key — dedup for free.
 */
export function createImagePort(doc: WorkspaceDoc): ImageRegistryPort {
  return {
    async add(bytes) {
      const hash = computeImageHash(bytes);
      doc.addImage(hash, bytes);
      return { hash };
    },
    async get(hash) {
      return doc.getImage(hash);
    },
  };
}
