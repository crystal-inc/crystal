import type { ImagePaint } from '@repo/paint';
import { computeImageHash } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';

export async function stageImagePaint(
  doc: WorkspaceDoc,
  file: Blob,
): Promise<ImagePaint> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const imageHash = computeImageHash(bytes);
  doc.addImage(imageHash, bytes);
  return { type: 'image', imageHash, scaleMode: 'fill' };
}
