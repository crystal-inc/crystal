import { useSyncExternalStore } from 'react';
import { useMcpToolsAvailable } from '@/features/product-access/useProductAccess';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createLocalMcpExecution } from '../application/localMcpExecution';
import {
  hostedAgentLibraryId,
  localAgentDocuments,
} from '@/features/agent/local/localAgentDocuments';
import { helperPrincipalLeaseFor } from '@/features/agent/local/helperPrincipalLease';
import { useWorkspaceResourceTransport } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { createMcpCanvasActivityBridge } from '../application/mcpCanvasActivity';
import { sendDesignToolRequest } from '../application/designToolRequest';
import type { DesignToolRequest } from '@repo/api-contracts/mcp-host/design-tools';
import { useMountEffect } from '@repo/shared/react';
import { devTrace } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { toolFailure } from '@repo/api-contracts/mcp-host/relay';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { useMcpEditorContext } from '@/features/editor/core/hooks/useMcpEditorContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { createMcpHostOwner } from '../application/mcpHostOwner';
import {
  startMcpAppHostSession,
  type McpLibrary,
} from '../application/mcpLibraryHost';
import { useMcpHostOwner } from './McpAppHost';
import { getClientHost } from '@/platform';
import { withProjectMcpExecution } from '../application/projectMcpExecution';
import { withBrowserMcpExecution } from '../application/browserMcpExecution';
import { CodeProjectWorkspaceAttachment } from '@/features/editor/core/code-projects/CodeProjectWorkspaceAttachment';
import { useBrowserTool } from '@/features/editor/ui/editor/components/useBrowserTool';
import type { BrowserExecute } from '@repo/api-contracts';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { withEditorMcpTools } from '../application/editorMcpTools';
import { createEditorMcpTools } from '../application/createEditorMcpTools';

// Reopening the same document id still creates a new native execution lifetime.
const documentLifetimes = new WeakMap<WorkspaceDoc, number>();
let nextDocumentLifetime = 0;
function documentLifetime(document: WorkspaceDoc) {
  let lifetime = documentLifetimes.get(document);
  if (lifetime === undefined) {
    lifetime = ++nextDocumentLifetime;
    documentLifetimes.set(document, lifetime);
  }
  return lifetime;
}

export function McpWorkspaceAttachment({
  document,
}: {
  document: WorkspaceDoc;
}) {
  return (
    <WorkspaceAttachment key={documentLifetime(document)} document={document} />
  );
}
function WorkspaceAttachment({ document }: { document: WorkspaceDoc }) {
  const browser = useBrowserTool(document);
  const available = useMcpToolsAvailable();
  const mcp = getClientHost().mcp;
  const relayOrigin = mcp?.relayOrigin ?? env.VITE_MCP_RELAY_ORIGIN;
  return (
    <>
      <CodeProjectWorkspaceAttachment document={document} />
      {relayOrigin && available ? (
        <AuthenticatedWorkspaceAttachment
          document={document}
          relayOrigin={relayOrigin}
          resolveRelayOrigin={mcp?.resolveRelayOrigin}
          browser={browser}
        />
      ) : null}
    </>
  );
}
interface ConnectedWorkspaceProps {
  document: WorkspaceDoc;
  relayOrigin: string;
  resolveRelayOrigin?: () => Promise<string>;
  browser: BrowserExecute | undefined;
}

/** Availability owns authenticated admission; unavailable editor surfaces need no auth subscription. */
function AuthenticatedWorkspaceAttachment(props: ConnectedWorkspaceProps) {
  const { session } = useAuthServices();
  const binding = useOptionalWorkspaceDocumentBinding();
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const identity =
    snapshot.status === 'authenticated'
      ? snapshot.principal.userId + ':' + snapshot.principal.sessionId
      : snapshot.status;
  return (
    <ConnectedWorkspace
      key={JSON.stringify([
        props.document.id,
        props.relayOrigin,
        identity,
        binding?.ref.origin,
      ])}
      {...props}
    />
  );
}

function ConnectedWorkspace({
  document,
  relayOrigin,
  resolveRelayOrigin,
  browser,
}: ConnectedWorkspaceProps) {
  const { session, transitions } = useAuthServices();
  const binding = useOptionalWorkspaceDocumentBinding();
  const originFetch = useWorkspaceResourceTransport(document);
  const agent = useOptionalAgentSessionService();
  const sync = useDocumentSync();
  const readEditorContext = useMcpEditorContext(document);
  const canvas = useOptionalCanvasSession();
  const owner = useMcpHostOwner();
  useMountEffect(() => {
    const initial = session.getSnapshot();
    if (
      initial.status !== 'authenticated' ||
      !binding ||
      binding.ref.workspaceId !== document.id
    )
      return;
    const origin = binding.ref.origin;
    const host = getClientHost();
    let disposed = false;
    const assertActive = () => {
      const current = session.getSnapshot();
      if (
        disposed ||
        document.ydoc.isDestroyed ||
        current.status !== 'authenticated' ||
        current.principal.userId !== initial.principal.userId ||
        current.principal.sessionId !== initial.principal.sessionId ||
        transitions?.getSnapshot().changing
      )
        throw new Error('Crystal MCP account or document changed.');
    };
    const native = host.localAgent && host.mcp?.authorizeLocalHost;
    const scope =
      origin.kind === 'local' || native
        ? {
            userId: origin.accountId,
            sessionId: initial.principal.sessionId,
            libraryId:
              origin.kind === 'local'
                ? origin.libraryId
                : hostedAgentLibraryId(origin.endpoint),
          }
        : undefined;
    if (scope && (!host.localAgent || !host.mcp?.authorizeLocalHost)) return;
    const local =
      scope && host.localAgent
        ? createLocalMcpExecution({
            host: host.localAgent,
            principals: helperPrincipalLeaseFor(host),
            scope: { ...scope, documentId: document.id },
            documents: localAgentDocuments,
            assertActive,
          })
        : undefined;
    const authorized = local
      ? (input: RequestInfo | URL, init?: RequestInit) =>
          local.fetch(new Request(input, init))
      : origin.kind === 'hosted'
        ? (originFetch ?? createAuthorizedFetch(session))
        : undefined;
    if (!authorized) return;
    const requestOrigin = local ? 'http://local-agent' : env.VITE_API_URL;
    const lease = agent?.canvas.acquire(document);
    const activity = createMcpCanvasActivityBridge(lease?.store);
    const request = async (
      input: Omit<DesignToolRequest, 'editorContext'>,
      signal?: AbortSignal,
    ) => {
      if (input.action !== 'release') {
        assertActive();
        if (local)
          await localAgentDocuments.whenReady(document.id, signal, {
            mayWait: input.action === 'describe',
          });
        else await sync?.waitForReady(document.id);
        assertActive();
      }
      signal?.throwIfAborted();
      const editorContext = readEditorContext();
      const working =
        input.action === 'call' &&
        input.name !== 'guide' &&
        input.name !== 'complete_node_work' &&
        typeof input.connectionId === 'string' &&
        typeof input.callId === 'string'
          ? activity.begin({
              connectionId: input.connectionId,
              callId: input.callId,
              pageId: editorContext.pageId,
              nodeIds: editorContext.selectedIds,
            })
          : undefined;
      if (
        !working &&
        input.action === 'call' &&
        typeof input.connectionId === 'string'
      )
        activity.noteCall(input.connectionId);
      let succeeded = false;
      try {
        const result = await sendDesignToolRequest(
          authorized,
          requestOrigin,
          {
            ...input,
            editorContext,
            ...(input.action === 'call' ? { activityStream: true } : {}),
          },
          signal,
          {
            onActivity: (activity) => working?.receive(activity),
            onWork: (work) => {
              if (typeof input.connectionId === 'string')
                activity.setWork(input.connectionId, work);
            },
          },
        );
        succeeded = !result.isError;
        return result;
      } finally {
        working?.dispose(!succeeded);
      }
    };
    // The app's one relay connection carries this file; without an app host, its own.
    const hostOwner =
      owner ?? createMcpHostOwner<McpLibrary>(startMcpAppHostSession);
    const withdraw = hostOwner.contribute({
      openFileId: document.id,
      session: {
        relayOrigin,
        resolveRelayOrigin,
        authorization:
          scope && host.mcp?.authorizeLocalHost
            ? { kind: 'local', scope, authorize: host.mcp.authorizeLocalHost }
            : { kind: 'hosted', apiOrigin: env.VITE_API_URL },
        session,
        onStatus: (phase, detail) =>
          devTrace('design-agent.mcp-host', () => ({ phase, detail })),
        execution: withEditorMcpTools(
          withBrowserMcpExecution(
            withProjectMcpExecution(
              {
                async execute(name, args, context) {
                  try {
                    return await request(
                      {
                        action: name === '__describe' ? 'describe' : 'call',
                        connectionId: context.connectionId,
                        documentId: document.id,
                        ...(name === '__describe'
                          ? {}
                          : { name, args, callId: crypto.randomUUID() }),
                      },
                      context.signal,
                    );
                  } catch (error) {
                    return toolFailure(error);
                  }
                },
                async releaseConnection(connectionId) {
                  try {
                    await request({
                      action: 'release',
                      connectionId,
                      documentId: document.id,
                    });
                  } finally {
                    activity.disconnect(connectionId);
                  }
                },
              },
              document.id,
              getClientHost().localAi,
            ),
            browser,
          ),
          createEditorMcpTools({
            document,
            session: canvas,
            ...(agent
              ? {
                  agent: {
                    service: agent,
                    readEditorContext,
                    waitForReady: async (id) => sync?.waitForReady(id),
                  },
                }
              : {}),
          }),
        ),
      },
    });
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      withdraw();
      if (!owner) hostOwner.close();
      void local?.dispose();
      activity.dispose();
      lease?.release();
    };
    const stopSession = session.subscribe(() => {
      try {
        assertActive();
      } catch {
        dispose();
      }
    });
    const stopTransitions = transitions?.subscribe(() => {
      if (transitions.getSnapshot().changing) dispose();
    });
    return () => {
      stopSession();
      stopTransitions?.();
      dispose();
    };
  });
  return null;
}

/** Who captures a web page for `import` here: the server when entitled, else this device. */
