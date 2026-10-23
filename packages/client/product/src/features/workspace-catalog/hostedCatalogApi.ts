import { subscribeSharedHostedCatalogEvents } from './sharedHostedCatalogEvents';
import {
  createResourceLinkContext,
  createResourceOriginTransport,
  type ResourceOrigin,
} from './resourceLinkContext';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import {
  hostedCatalogBootstrapV2Schema,
  type ApiContractClient,
  type GetPreviewManifestInput,
  type WorkspacePreviewManifest,
} from '@repo/api-contracts';
import {
  createHostedWorkspaceCatalog,
  createLocalWorkspaceCatalog,
  decodeHostedCatalogBootstrap,
  HostedWorkspacePreviewRepository,
  type WorkspaceCatalog,
  type HostedCatalogEventListener,
  type HostedCatalogSubscribeOptions,
  type OpenHostedCatalogEvents,
} from '@repo/workspace/catalog';
import {
  createHostedCatalogScope,
  createHostedCatalogTransport,
  type HostedCatalogScope,
} from './hostedCatalogTransport';

export interface HostedCatalogRuntime {
  scope: HostedCatalogScope;
  api: ApiContractClient;
  version: 1 | 2;
  /** Team creation is unavailable unless the server explicitly enables it. */
  teamsEnabled?: boolean;
  links: ReturnType<typeof createResourceLinkContext>;
}

const openActorCatalogEvents = (
  scope: HostedCatalogScope,
): OpenHostedCatalogEvents => {
  const api = createHostedCatalogApi(scope);
  return (sinceSeq, signal) => api.catalog.events({ sinceSeq }, { signal });
};

/** Actor-wide invalidations share transport; document/link reads keep their own capture. */
export function subscribeHostedCatalogEvents(
  input: Parameters<typeof createHostedCatalogScope>[0],
  listener: HostedCatalogEventListener,
  options?: HostedCatalogSubscribeOptions,
): () => void {
  return subscribeSharedHostedCatalogEvents(
    input,
    listener,
    openActorCatalogEvents,
    options,
  );
}

/** Full typed API for one authenticated lifetime. Raw compatibility bootstrap is normalized here. */
export function createHostedCatalogApi(
  scope: HostedCatalogScope,
  origin?: ResourceOrigin,
  destinationOrigin?: ResourceOrigin,
): ApiContractClient {
  const links = createResourceLinkContext({ scope });
  return createORPCClient(
    new RPCLink({
      interceptors: [
        async ({ next }) => {
          scope.assertActive();
          const value = await next();
          scope.assertActive();
          return value;
        },
      ],
      headers: (_options, _path, value) => {
        scope.assertActive();
        let captured = origin;
        if (!captured && value && typeof value === 'object') {
          if ('workspaceId' in value && typeof value.workspaceId === 'string')
            captured = links.capture({
              kind: 'workspace',
              id: value.workspaceId,
            });
          else if ('projectId' in value && typeof value.projectId === 'string')
            captured = links.capture({ kind: 'project', id: value.projectId });
          else if (
            'query' in value &&
            value.query &&
            typeof value.query === 'object' &&
            'kind' in value.query &&
            value.query.kind === 'project' &&
            'projectId' in value.query &&
            typeof value.query.projectId === 'string'
          )
            captured = links.capture({
              kind: 'project',
              id: value.query.projectId,
            });
          else if (
            'resource' in value &&
            value.resource &&
            typeof value.resource === 'object' &&
            'kind' in value.resource &&
            'id' in value.resource &&
            typeof value.resource.id === 'string' &&
            (value.resource.kind === 'project' ||
              value.resource.kind === 'workspace')
          )
            captured = links.capture({
              kind: value.resource.kind,
              id: value.resource.id,
            });
        }
        const headers: Record<string, string> = {};
        if (captured) {
          const link = createResourceOriginTransport(scope, captured).headers()[
            'x-crystal-resource-link'
          ];
          if (link) headers['x-crystal-resource-link'] = link;
        }
        if (
          destinationOrigin &&
          (_path.join('/') === 'catalog/transfers/preview' ||
            _path.join('/') === 'catalog/transfers/commit')
        ) {
          createResourceOriginTransport(
            scope,
            destinationOrigin,
          ).assertActive();
          if (
            !value ||
            typeof value !== 'object' ||
            !('resource' in value) ||
            !value.resource ||
            typeof value.resource !== 'object' ||
            !('kind' in value.resource) ||
            value.resource.kind !== 'workspace' ||
            !('destination' in value) ||
            !value.destination ||
            typeof value.destination !== 'object' ||
            !('kind' in value.destination) ||
            value.destination.kind !== 'project' ||
            !('projectId' in value.destination) ||
            destinationOrigin.resource.kind !== 'project' ||
            value.destination.projectId !== destinationOrigin.resource.id
          )
            throw new Error(
              'Transfer destination does not match its acquired origin.',
            );
          if (destinationOrigin.linkId !== undefined) {
            if (
              !destinationOrigin.linkId.length ||
              destinationOrigin.linkId.length > 512 ||
              /[\r\n]/.test(destinationOrigin.linkId)
            )
              throw new Error('Invalid transfer destination link.');
            headers['x-crystal-transfer-destination-link'] =
              destinationOrigin.linkId;
          }
        }
        return headers;
      },
      url: new URL('/rpc', scope.endpoint).href,
      fetch: async (request, init) => {
        const response = await scope.fetch(request, init);
        if (
          new URL(request.url).pathname === '/rpc/catalog/bootstrap' &&
          response.ok
        ) {
          const body = hostedCatalogBootstrapV2Schema.parse(
            await response.json(),
          );
          scope.assertActive();
          return Response.json({ json: body });
        }
        return response;
      },
    }),
  );
}

/** Select only from the authenticated server marker, including when teams are disabled. */
export async function openHostedWorkspaceCatalog(
  input: Parameters<typeof createHostedCatalogScope>[0],
): Promise<{ catalog: WorkspaceCatalog; runtime: HostedCatalogRuntime }> {
  const scope = createHostedCatalogScope(input);
  let catalog: WorkspaceCatalog | undefined;
  try {
    const response = await scope.fetch(
      new URL('/rpc/catalog/bootstrap', scope.endpoint),
      { method: 'POST' },
    );
    if (!response.ok)
      throw new Error(`Hosted catalog request failed (${response.status})`);
    const raw: unknown = await response.json();
    scope.assertActive();
    const api = createHostedCatalogApi(scope);
    const links = createResourceLinkContext({ scope });
    const version =
      raw &&
      typeof raw === 'object' &&
      'capabilities' in raw &&
      raw.capabilities &&
      typeof raw.capabilities === 'object' &&
      'catalog' in raw.capabilities
        ? raw.capabilities.catalog
        : null;
    let teamsEnabled = false;
    if (version === 2) {
      teamsEnabled =
        hostedCatalogBootstrapV2Schema.parse(raw).capabilities.teamsEnabled;
      const previewListeners = new Set<() => void>();
      const references = new Map<
        string,
        { reference: string; origin: ResourceOrigin }
      >();
      const aliases = new Map<string, string>();
      const rememberManifest = (
        manifest: WorkspacePreviewManifest | null,
        origin: ResourceOrigin,
      ) => {
        if (!manifest?.reference) return manifest;
        const key = JSON.stringify([
          manifest.workspaceId,
          manifest.reference,
          origin.linkId,
        ]);
        let alias = aliases.get(key);
        if (!alias) {
          alias = `hosted-preview:${crypto.randomUUID()}`;
          aliases.set(key, alias);
          references.set(alias, { reference: manifest.reference, origin });
        }
        return { ...manifest, reference: alias };
      };
      const getManifest = async (value: GetPreviewManifestInput) => {
        const origin = links.capture({
          kind: 'workspace',
          id: value.workspaceId,
        });
        const result = await createHostedCatalogApi(
          scope,
          origin,
        ).catalog.previews.getManifest(value);
        scope.assertActive();
        return rememberManifest(result, origin);
      };
      const previews = new HostedWorkspacePreviewRepository({
        client: {
          getManifest,
          getManifests: (value) =>
            Promise.all(
              value.workspaceIds.map((workspaceId) =>
                getManifest({ workspaceId, at: value.at }),
              ),
            ),
          readAsset: async (value) => {
            const captured = references.get(value.reference);
            return captured
              ? createHostedCatalogApi(
                  scope,
                  captured.origin,
                ).catalog.previews.readAsset({ reference: captured.reference })
              : null;
          },
          markStale: (value) => api.catalog.previews.markStale(value),
          beginGeneration: (value) =>
            api.catalog.previews.beginGeneration(value),
          commitGeneration: (value) =>
            api.catalog.previews.commitGeneration(value),
          failGeneration: (value) => api.catalog.previews.failGeneration(value),
        },
        assertActive: scope.assertActive,
        subscribe: (listener) => {
          previewListeners.add(listener);
          return () => previewListeners.delete(listener);
        },
      });
      catalog = await createHostedWorkspaceCatalog({
        api,
        previews,
        signal: scope.signal,
        subscribeEvents: (listener, options) =>
          subscribeHostedCatalogEvents(
            { ...input, signal: scope.signal },
            listener,
            options,
          ),
        session: {
          getSnapshot: () => {
            const snapshot = input.session.getSnapshot();
            return snapshot.status === 'authenticated'
              ? snapshot.principal
              : null;
          },
          subscribe: input.session.subscribe,
        },
      });
      const stopPreviews = catalog.subscribe(() => {
        for (const listener of previewListeners) listener();
      });
      const destroy = catalog.destroy;
      catalog.destroy = async () => {
        stopPreviews();
        previewListeners.clear();
        references.clear();
        aliases.clear();
        scope.destroy();
        await destroy();
      };
    } else if (version === 1) {
      const bootstrap = decodeHostedCatalogBootstrap(raw);
      if (bootstrap.bootstrapIds.userId !== scope.userId)
        throw new Error('The hosted catalog account changed.');
      const remote = createHostedCatalogTransport({
        baseUrl: scope.endpoint,
        session: scope.session,
        userId: scope.userId,
        fetch: scope.fetch,
        assertActive: scope.assertActive,
      });
      catalog = await createLocalWorkspaceCatalog({
        dbName: `designer-hosted-workspace-catalog-v1:${input.baseUrl}:${scope.userId}`,
        ...bootstrap,
        remote,
        resourceKey: scope.key,
      });
      const destroy = catalog.destroy;
      catalog.destroy = async () => {
        scope.destroy();
        await destroy();
      };
    } else throw new Error('Unsupported hosted catalog capability.');
    scope.assertActive();
    return { catalog, runtime: { api, scope, version, links, teamsEnabled } };
  } catch (error) {
    scope.destroy();
    await catalog?.destroy();
    throw error;
  }
}
