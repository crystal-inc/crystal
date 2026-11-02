import { decodeHostedCatalogBootstrap } from '@repo/workspace/catalog';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import type { SendRequest } from '@/features/auth/authorizedFetch';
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
  fetch?: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  assertActive?: () => void;
}) {
  const assertAccount = () => {
    input.assertActive?.();
    const snapshot = input.session.getSnapshot();
    if (
      snapshot.status !== 'authenticated' ||
      snapshot.principal.userId !== input.userId
    )
      throw new Error('The hosted catalog account changed.');
  };
  const fetch =
    input.fetch ??
    createAuthorizedFetch(input.session, {
      beforeSend: assertAccount,
    });
  async function request(path: string, init?: RequestInit): Promise<object> {
    assertAccount();
    const response = await fetch(new URL(path, input.baseUrl), init);
    assertAccount();
    if (!response.ok)
      throw new Error(`Hosted catalog request failed (${response.status})`);
    const body: unknown = await response.json();
    assertAccount();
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

/** A permanently retired endpoint/account/session lifetime, shared by RPC and assets. */
export function createHostedCatalogScope(input: {
  baseUrl: string;
  session: BrowserAuthSession;
  signal?: AbortSignal;
  fetch?: SendRequest;
}) {
  const snapshot = input.session.getSnapshot();
  if (snapshot.status !== 'authenticated')
    throw new Error('Sign in before opening the hosted catalog.');
  const { userId, sessionId } = snapshot.principal;
  const endpoint = new URL(input.baseUrl).href;
  const controller = new AbortController();
  const urls = new Set<string>();
  const retire = () => {
    controller.abort();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  };
  const assertActive = () => {
    const current = input.session.getSnapshot();
    if (
      controller.signal.aborted ||
      input.signal?.aborted ||
      current.status !== 'authenticated' ||
      current.principal.userId !== userId ||
      current.principal.sessionId !== sessionId
    ) {
      retire();
      throw new Error('The hosted catalog session changed.');
    }
  };
  const unsubscribe = input.session.subscribe(() => {
    try {
      assertActive();
    } catch {
      /* Permanent retirement. */
    }
  });
  input.signal?.addEventListener('abort', retire, { once: true });
  const guard = async <T>(run: () => Promise<T>) => {
    assertActive();
    const result = await run();
    assertActive();
    return result;
  };
  const session = {
    ...input.session,
    getRequestAuthorization: () =>
      guard(() => input.session.getRequestAuthorization()),
    reauthorize: (rejected: Parameters<BrowserAuthSession['reauthorize']>[0]) =>
      guard(() => input.session.reauthorize(rejected)),
    invalidate: () => {
      assertActive();
      input.session.invalidate();
    },
    requireRealtimeProtocols: () =>
      guard(() => input.session.requireRealtimeProtocols()),
    reauthorizeRealtimeProtocols: (rejected: readonly string[]) =>
      guard(() => input.session.reauthorizeRealtimeProtocols(rejected)),
  };
  const authorized = createAuthorizedFetch(session, {
    beforeSend: assertActive,
    fetch: input.fetch,
  });
  const fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
    assertActive();
    const request = new Request(url, init);
    if (new URL(request.url).origin !== new URL(endpoint).origin)
      throw new Error('Hosted credentials cannot leave the server origin.');
    const response = await authorized(
      new Request(request, {
        signal: AbortSignal.any([controller.signal, request.signal]),
      }),
    );
    try {
      assertActive();
    } catch (error) {
      // A late response still belongs to this retired scope until handed off.
      try {
        await response.body?.cancel();
      } catch {
        // Cleanup must preserve the original retirement error.
      }
      throw error;
    }
    return response;
  };
  return {
    endpoint,
    userId,
    sessionId,
    key: JSON.stringify([endpoint, userId, sessionId, crypto.randomUUID()]),
    signal: controller.signal,
    session,
    assertActive,
    fetch,
    async assetUrl(url: string) {
      assertActive();
      const target = new URL(url, endpoint);
      if (target.protocol !== 'https:' && target.protocol !== 'http:')
        throw new Error('Invalid public asset URL.');
      // External public avatars keep their URL and never receive server credentials.
      if (target.origin !== new URL(endpoint).origin) return target.href;
      const response = await fetch(target);
      assertActive();
      if (!response.ok)
        throw new Error(`Hosted asset request failed (${response.status})`);
      const blob = await response.blob();
      assertActive();
      const objectUrl = URL.createObjectURL(blob);
      urls.add(objectUrl);
      return objectUrl;
    },
    destroy() {
      retire();
      unsubscribe();
      input.signal?.removeEventListener('abort', retire);
    },
  };
}
export type HostedCatalogScope = ReturnType<typeof createHostedCatalogScope>;
