import type { ImagePaint } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { stageImage } from './stageImage';

export async function stageImagePaint(
  doc: WorkspaceDoc,
  file: Blob,
): Promise<ImagePaint> {
  return {
    type: 'image',
    imageHash: await stageImage(doc, file),
    scaleMode: 'fill',
  };
}
