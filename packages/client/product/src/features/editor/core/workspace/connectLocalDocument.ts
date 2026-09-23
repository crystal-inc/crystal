import type { WorkspaceDocumentSnapshot } from '@repo/workspace';
import type { RpcSessionAuthority } from '@/features/auth/authSession';

export function createLocalDocumentConnection(input: {
  baseUrl: string;
  session: RpcSessionAuthority;
  fetch?: typeof globalThis.fetch;
}): (snapshot: WorkspaceDocumentSnapshot) => Promise<void> {
  const unavailable =
    'Could not connect this workspace to the local server. Check that the local server is running, then retry.';
  return async ({ workspaceId, update }) => {
    if (update.byteLength > 8 * 1024 * 1024) {
      throw new Error(
        'This document exceeds the 8 MiB local connection limit.',
      );
    }
    const chunks: string[] = [];
    for (let offset = 0; offset < update.byteLength; offset += 32768) {
      chunks.push(
        String.fromCharCode(...update.subarray(offset, offset + 32768)),
      );
    }
    const send = (proof: string) =>
      (input.fetch ?? globalThis.fetch)(
        new URL('/rpc/localDocuments/connect', input.baseUrl),
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'x-crystal-csrf': proof,
          },
          body: JSON.stringify({
            documentId: workspaceId,
            snapshot: btoa(chunks.join('')),
          }),
        },
      ).catch(() => {
        throw new Error(unavailable);
      });
    let proof = await input.session.getCsrfToken();
    let response = await send(proof);
    if (response.status === 401) {
      const current = await input.session.getCsrfToken().catch(() => null);
      if (current !== null && current !== proof) {
        proof = current;
        response = await send(current);
      }
    }
    const body: unknown = response.ok
      ? null
      : await response.json().catch(() => null);
    const code =
      body !== null && typeof body === 'object' && 'error' in body
        ? body.error
        : null;
    if (response.status === 401 || code === 'AUTH_REQUEST_FORBIDDEN') {
      const current = await input.session.getCsrfToken().catch(() => null);
      if (current === null || current === proof) input.session.invalidate();
      throw new Error(
        'Your session expired. Sign in to connect this document.',
      );
    }
    if (code === 'LOCAL_DOCUMENT_ACCESS_DENIED')
      throw new Error('You do not have edit access to this server document.');
    if (response.status === 422)
      throw new Error(
        'This document cannot be connected because its saved snapshot is incompatible.',
      );
    if (!response.ok) throw new Error(unavailable);
  };
}
