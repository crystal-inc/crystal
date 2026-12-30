import type { WorkspaceDoc } from '@repo/workspace';
import type { ImageRegistryPort } from '@crystal/universal-plugin/session';
import { computeImageHash } from '@repo/shared';
import { convertImage } from '@/shared/images/convertImage';
import { DOCUMENT_IMAGE_FORMATS } from '@/shared/images/imageConversionRules';

/**
 * The product image port: the SDK's neutral `createImage` capability
 * drives this over the `WorkspaceDoc` content-addressed image registry
 * (`addImageWhenRoom(hash, bytes)` / `getImage(hash)`). `figma.createImage(bytes)` →
 * `runtime.image.create` → `add`; `figma.getImageByHash(hash).getBytesAsync()`
 * → `get`.
 *
 * A plugin's bytes are first brought to a format and size the render engine
 * decodes (`convertImage`); the hash names what the document holds, so `get`
 * answers those bytes. Bytes no browser decoder reads reject `add` with
 * `ImageConversionError`. The hash comes from {@link computeImageHash}, the
 * one digest every producer uses, so identical bytes always map to the same
 * registry key: dedup for free.
 */
export function createImagePort(doc: WorkspaceDoc): ImageRegistryPort {
  return {
    async add(bytes) {
      const image = await convertImage(new Uint8Array(bytes), {
        keep: DOCUMENT_IMAGE_FORMATS,
      });
      const hash = computeImageHash(image.bytes);
      await doc.addImageWhenRoom(hash, image.bytes);
      return { hash };
    },
    async get(hash) {
      return doc.getImage(hash);
    },
  };
}
