import type { WorkspaceDoc } from '@repo/workspace';
import { decodeDataUrl, getImageDimensions } from '@repo/shared';

/** Resolve through the same local bytes and browser decode seam as image import. */
export async function loadHtmlImageSize(
  doc: WorkspaceDoc | null,
  source: string,
  held?: Uint8Array,
): Promise<{ width: number; height: number } | null> {
  try {
    const inline = source.startsWith('data:') ? decodeDataUrl(source) : null;
    const bytes =
      held ?? (inline?.ok ? inline.bytes : await doc?.loadImage(source));
    if (!bytes) return null;
    return await getImageDimensions(new File([new Uint8Array(bytes)], 'image'));
  } catch {
    return null;
  }
}
