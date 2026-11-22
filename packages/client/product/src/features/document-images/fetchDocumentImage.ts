import { isStoredImageKey } from '@repo/shared';

export type DocumentImageFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

/** A missing document image returns null. Authorization and transport failures propagate. */
export async function fetchDocumentImage(
  baseUrl: string | URL,
  fetch: DocumentImageFetch,
  workspaceId: string,
  key: string,
  init?: RequestInit,
): Promise<Uint8Array | null> {
  if (!isStoredImageKey(key)) return null;
  const url = new URL(
    `/rpc/documents/${encodeURIComponent(workspaceId)}/images/${key}`,
    baseUrl,
  );
  const response = await fetch(url, init);
  if (response.status === 404) return null;
  if (!response.ok)
    throw Object.assign(
      new Error('Could not load an image of this document.'),
      {
        status: response.status,
      },
    );
  return new Uint8Array(await response.arrayBuffer());
}
