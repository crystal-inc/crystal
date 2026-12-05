import { sha256 } from '@repo/shared';
import { resourceIdSchema } from '@repo/api-contracts';
import type { HostedCatalogScope } from './hostedCatalogTransport';

type ContentResource = Readonly<{ kind: 'project' | 'workspace'; id: string }>;
export type ResourceOrigin = Readonly<{
  endpoint: string;
  accountId: string;
  sessionId: string;
  resource: ContentResource;
  linkId?: string;
}>;
const scopeMemory = new WeakMap<HostedCatalogScope, Map<string, string>>();
type LinkStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** URL knowledge is scoped navigation context, never an access grant or an agent continuation. */
export function createResourceLinkContext(input: {
  scope: HostedCatalogScope;
  storage?: LinkStorage;
}) {
  const { scope } = input;
  const memory = scopeMemory.get(scope) ?? new Map<string, string>();
  scopeMemory.set(scope, memory);
  const storage =
    input.storage ??
    (typeof sessionStorage === 'undefined' ? undefined : sessionStorage);
  const prefix = JSON.stringify([
    'crystal-resource-link',
    scope.endpoint,
    scope.userId,
    scope.sessionId,
  ]);
  const key = (resource: ContentResource) =>
    `${prefix}:${resource.kind}:${resource.id}`;
  const read = (resource: ContentResource) => {
    try {
      return (
        memory.get(key(resource)) ??
        storage?.getItem(key(resource)) ??
        undefined
      );
    } catch {
      return memory.get(key(resource));
    }
  };
  const remember = (url: string) => {
    scope.assertActive();
    const current = new URL(url);
    const match = /^\/(workspace|project)\/([^/]+)$/.exec(current.pathname);
    if (!match) return;
    const id = resourceIdSchema.parse(decodeURIComponent(match[2]!));
    const values = current.searchParams.getAll('linkId');
    if (!values.length) return;
    if (
      values.length !== 1 ||
      !values[0] ||
      values[0].length > 512 ||
      /[\r\n]/.test(values[0])
    )
      throw new Error('Invalid resource link URL.');
    const resource = { kind: match[1] as ContentResource['kind'], id };
    memory.set(key(resource), values[0]);
    try {
      storage?.setItem(key(resource), values[0]);
    } catch {
      /* Memory still carries this navigation. */
    }
  };
  return {
    remember,
    capture(resource: ContentResource): ResourceOrigin {
      scope.assertActive();
      resourceIdSchema.parse(resource.id);
      if (typeof location !== 'undefined') remember(location.href);
      const linkId = read(resource);
      return Object.freeze({
        endpoint: scope.endpoint,
        accountId: scope.userId,
        sessionId: scope.sessionId,
        resource: Object.freeze({ ...resource }),
        ...(linkId ? { linkId } : {}),
      });
    },
  };
}

/** Every follow-up uses this immutable origin even after a replacement URL is admitted. */
export function createResourceOriginTransport(
  scope: HostedCatalogScope,
  origin: ResourceOrigin,
) {
  const assertActive = () => {
    scope.assertActive();
    if (
      origin.endpoint !== scope.endpoint ||
      origin.accountId !== scope.userId ||
      origin.sessionId !== scope.sessionId
    )
      throw new Error('The resource origin session changed.');
  };
  const headers = () => {
    assertActive();
    return origin.linkId ? { 'x-crystal-resource-link': origin.linkId } : {};
  };
  return {
    origin,
    headers,
    assertActive,
    fetch: async (url: RequestInfo | URL, init?: RequestInit) => {
      assertActive();
      const request = new Request(url, init);
      const next = new Headers(request.headers);
      next.delete('x-crystal-resource-link');
      for (const [name, value] of Object.entries(headers()))
        next.set(name, value);
      const response = await scope.fetch(request, {
        headers: next,
        signal: init?.signal ?? request.signal,
      });
      assertActive();
      return response;
    },
    realtimeEndpoint(url: string) {
      assertActive();
      const endpoint = new URL(url);
      if (endpoint.origin !== new URL(scope.endpoint).origin)
        throw new Error('Invalid realtime origin.');
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      endpoint.searchParams.delete('linkId');
      if (origin.linkId) endpoint.searchParams.set('linkId', origin.linkId);
      return endpoint.href;
    },
    webSocketProtocols: () => {
      assertActive();
      return scope.session.requireRealtimeProtocols();
    },
    reauthorizeWebSocketProtocols: (rejected: readonly string[]) => {
      assertActive();
      return scope.session.reauthorizeRealtimeProtocols(rejected);
    },
  };
}

/** Same immutable identity for imported population and the editor's acquired V2 document. */
export function hostedWorkspaceCacheKey(origin: ResourceOrigin): string {
  return sha256(
    JSON.stringify([
      'hosted-workspace-v2',
      origin.endpoint,
      origin.accountId,
      origin.sessionId,
      origin.resource.id,
      origin.linkId ?? null,
    ]),
  );
}
