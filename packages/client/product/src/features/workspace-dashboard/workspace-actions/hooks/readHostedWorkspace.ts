import { WorkspaceDoc } from '@repo/workspace';
import {
  collectAssets,
  fromWorkspace,
  pack,
  print,
} from '@repo/crystal-format';
import {
  installLocalMutationGuard,
  LocalMutationDeniedError,
} from '@repo/engine/scene';
import {
  createHostedCatalogApi,
  type HostedCatalogRuntime,
} from '@/features/workspace-catalog/hostedCatalogApi';
import {
  createResourceOriginTransport,
  type ResourceOrigin,
} from '@/features/workspace-catalog/resourceLinkContext';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeClientOptions,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';

/** Private, unpersisted read of the current canonical source. Never opens another session's cache. */
export async function readHostedWorkspace(
  runtime: HostedCatalogRuntime,
  origin: ResourceOrigin,
  options: {
    signal?: AbortSignal;
    webSocketFactory?: WorkspaceRealtimeClientOptions['webSocketFactory'];
  } = {},
) {
  if (origin.resource.kind !== 'workspace')
    throw new Error('A file source is required.');
  const transport = createResourceOriginTransport(runtime.scope, origin);
  const api = createHostedCatalogApi(runtime.scope, origin);
  const signal = AbortSignal.any([
    runtime.scope.signal,
    ...(options.signal ? [options.signal] : []),
    AbortSignal.timeout(30000),
  ]);
  const assertExport = async () => {
    signal.throwIfAborted();
    transport.assertActive();
    const result = await api.catalog.workspaces.get(
      { workspaceId: origin.resource.id },
      { signal },
    );
    transport.assertActive();
    signal.throwIfAborted();
    if (!result.capabilities.canExport)
      throw new Error('You can no longer copy or export this file.');
    return result;
  };
  const metadata = await assertExport();
  const document = await WorkspaceDoc.createEphemeral({
    workspaceId: origin.resource.id,
    onFreshDocument: async () => 'await-authority',
  });
  const head = createWorkspaceHeadController(origin.resource.id);
  const refuseWrite = () => {
    throw new LocalMutationDeniedError('The copy source is read only.');
  };
  let client: ReturnType<typeof createWorkspaceRealtimeClient> | undefined;
  const createClient = () =>
    createWorkspaceRealtimeClient({
      document,
      head,
      endpoint: transport.realtimeEndpoint(
        new URL('/realtime/workspace', runtime.scope.endpoint).href,
      ),
      webSocketProtocols: transport.webSocketProtocols,
      reauthorizeWebSocketProtocols: transport.reauthorizeWebSocketProtocols,
      fetch: transport.fetch,
      webSocketFactory: options.webSocketFactory,
      freezeRealtimeUpdate: async () => refuseWrite(),
      enqueueLargeUpdate: async () => refuseWrite(),
    });
  const abort = () => {
    void client?.dispose();
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    client = createClient();
    await client.start();
    signal.throwIfAborted();
    head.store.requireAuthoritativeHead();
    if (document.isAwaitingAuthority())
      await document.completeFreshHydration('authoritative');
    installLocalMutationGuard(document.ydoc, refuseWrite);
    await assertExport();
    const model = fromWorkspace(document);
    const assets = collectAssets(document, model);
    const bytes = pack({
      text: print(model),
      images: assets.images,
      fonts: assets.fonts,
    });
    await assertExport();
    return { bytes, name: metadata.name };
  } finally {
    signal.removeEventListener('abort', abort);
    await client?.dispose();
    await document.destroy();
  }
}
