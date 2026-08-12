import type { Paint } from '@repo/paint';
import { encodeImageDataUrl } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';

export function imagePaintPreviewSrc(
  doc: Pick<WorkspaceDoc, 'getImage'>,
  paint: Paint,
): string | undefined {
  if (paint.type !== 'image') return undefined;
  const bytes = doc.getImage(paint.imageHash);
  return bytes ? encodeImageDataUrl(bytes) : undefined;
}
