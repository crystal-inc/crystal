import { computeImageHash } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Hand image bytes to the document and answer the key that names them. A fill
 * or an image node then references the key; the bytes are kept once.
 */
export async function stageImage(doc: WorkspaceDoc, file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const key = computeImageHash(bytes);
  doc.addImage(key, bytes);
  return key;
}
