import { decodeHostedCatalogBootstrap } from '@repo/workspace/catalog';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import type { BrowserAuthSession } from '@/features/auth/authSession';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1)
    binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function fromBase64(value: unknown): Uint8Array {
  if (typeof value !== 'string')
    throw new Error('Invalid hosted catalog response');
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function createHostedCatalogTransport(input: {
  baseUrl: string;
  session: BrowserAuthSession;
  userId: string;
}) {
  const assertAccount = () => {
    const snapshot = input.session.getSnapshot();
    if (
      snapshot.status !== 'authenticated' ||
      snapshot.principal.userId !== input.userId
    )
      throw new Error('The hosted catalog account changed.');
  };
  const fetch = createAuthorizedFetch(input.session, {
    beforeSend: assertAccount,
  });
  async function request(path: string, init?: RequestInit): Promise<object> {
    assertAccount();
    const response = await fetch(new URL(path, input.baseUrl), init);
    assertAccount();
    if (!response.ok)
      throw new Error(`Hosted catalog request failed (${response.status})`);
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object')
      throw new Error('Invalid hosted catalog response');
    return body;
  }
  async function updateRequest(path: string, init?: RequestInit) {
    const body = await request(path, init);
    return fromBase64(Reflect.get(body, 'update'));
  }
  return {
    async bootstrap() {
      const bootstrap = decodeHostedCatalogBootstrap(
        await request('/rpc/catalog/bootstrap', { method: 'POST' }),
      );
      if (bootstrap.bootstrapIds.userId !== input.userId)
        throw new Error('The hosted catalog account changed.');
      return bootstrap;
    },
    pull: () => updateRequest('/rpc/catalog/state'),
    push: (update: Uint8Array) =>
      updateRequest('/rpc/catalog/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ update: toBase64(update) }),
      }),
  };
}
