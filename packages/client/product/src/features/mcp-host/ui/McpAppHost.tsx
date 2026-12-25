import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createCacheScope, devTrace } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { useOptionalProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { helperPrincipalLeaseFor } from '@/features/agent/local/helperPrincipalLease';
import { getClientHost } from '@/platform';
import { env } from '@/env';
import {
  createMcpHostOwner,
  type McpHostOwner,
} from '../application/mcpHostOwner';
import {
  createMcpLibrary,
  startMcpAppHostSession,
  type McpLibrary,
} from '../application/mcpLibraryHost';
import type { DescribedTools } from '../application/withMcpFiles';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import { workspaceRoute } from '@/navigation/workspaceRoutes';

const McpHostOwnerContext = createContext<McpHostOwner | null>(null);

/** The app's MCP host owner, when the app mounts one; an editor contributes its file to it. */
export function useMcpHostOwner(): McpHostOwner | null {
  return use(McpHostOwnerContext);
}

/**
 * The app's one MCP host, for as long as the user is signed in: on the dashboard it serves
 * the account's local library (list, create and work on files by id, in the background), and
 * an open editor adds its file and its editor-only tools to it.
 */
export function McpAppHost({ children }: { children: ReactNode }) {
  const [owner] = useState(() =>
    createMcpHostOwner<McpLibrary>(startMcpAppHostSession),
  );
  useMountEffect(() => () => owner.close());
  return (
    <McpHostOwnerContext value={owner}>
      <McpLibraryBinding owner={owner} />
      {children}
    </McpHostOwnerContext>
  );
}

/** Provides the signed-in local library to the host while every capability it needs is here. */
function McpLibraryBinding({ owner }: { owner: McpHostOwner<McpLibrary> }) {
  const { session } = useAuthServices();
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const runtime = useOptionalProductRuntimeContext();
  const catalog = useOptionalWorkspaceCatalog();
  const documents = useOptionalWorkspaceDocumentService();
  const host = getClientHost();
  const relayOrigin = host.mcp?.relayOrigin ?? env.VITE_MCP_RELAY_ORIGIN;
  const origin = catalog?.origin;
  const accountId =
    runtime?.kind === 'online'
      ? runtime.access.userId
      : runtime?.kind === 'local-library'
        ? runtime.accountId
        : undefined;
  // Only local files for now: a hosted library keeps today's open-file host.
  const available =
    snapshot.status === 'authenticated' &&
    origin?.kind === 'local' &&
    origin.accountId === snapshot.principal.userId &&
    accountId === snapshot.principal.userId &&
    (runtime?.kind !== 'local-library' ||
      runtime.libraryId === origin.libraryId) &&
    !!catalog &&
    !!documents &&
    !!relayOrigin &&
    !!host.localAgent &&
    !!host.mcp?.authorizeLocalHost;
  if (!available) return null;
  return (
    <ProvidedLibrary
      key={JSON.stringify([
        snapshot.principal.userId,
        snapshot.principal.sessionId,
        origin.libraryId,
        relayOrigin,
      ])}
      owner={owner}
      relayOrigin={relayOrigin}
      libraryId={origin.libraryId}
    />
  );
}

function ProvidedLibrary({
  owner,
  relayOrigin,
  libraryId,
}: {
  owner: McpHostOwner<McpLibrary>;
  relayOrigin: string;
  libraryId: string;
}) {
  const { session, transitions } = useAuthServices();
  const catalog = useOptionalWorkspaceCatalog();
  const documents = useOptionalWorkspaceDocumentService();
  const navigation = useOptionalNavigation();
  useMountEffect(() => {
    const initial = session.getSnapshot();
    const host = getClientHost();
    const agent = host.localAgent;
    const authorize = host.mcp?.authorizeLocalHost;
    const origin = catalog?.origin;
    if (
      initial.status !== 'authenticated' ||
      !catalog ||
      !documents ||
      !agent ||
      !authorize ||
      origin?.kind !== 'local'
    )
      return;
    // The document tools' last description, for this account and session only.
    const cache = createCacheScope();
    const described = cache.slot<DescribedTools | null>(null);
    const assertActive = () => {
      const current = session.getSnapshot();
      if (
        cache.disposed ||
        current.status !== 'authenticated' ||
        current.principal.userId !== initial.principal.userId ||
        current.principal.sessionId !== initial.principal.sessionId ||
        transitions?.getSnapshot().changing
      )
        throw new Error('Crystal MCP account changed.');
    };
    const library = createMcpLibrary({
      origin,
      catalog: catalog.catalog,
      identity: catalog.identity,
      sessionId: initial.principal.sessionId,
      documents,
      agent,
      principals: helperPrincipalLeaseFor(host),
      agentDocuments: localAgentDocuments,
      described,
      ...(navigation
        ? {
            showFile: (fileId: string) =>
              navigation.navigate(
                workspaceRoute({ workspaceId: fileId, origin }),
              ),
          }
        : {}),
      assertActive,
      session: {
        relayOrigin,
        resolveRelayOrigin: host.mcp?.resolveRelayOrigin,
        authorization: {
          kind: 'local',
          scope: {
            userId: origin.accountId,
            sessionId: initial.principal.sessionId,
            libraryId,
          },
          authorize,
        },
        session,
        onStatus: (phase, detail) =>
          devTrace('design-agent.mcp-host', () => ({
            phase,
            detail,
            surface: 'library',
          })),
      },
    });
    const withdraw = owner.provideLibrary(library);
    const stopTransitions = transitions?.subscribe(() => {
      if (transitions.getSnapshot().changing) withdraw();
    });
    return () => {
      stopTransitions?.();
      withdraw();
      void library.dispose();
      cache.dispose();
    };
  });
  return null;
}
