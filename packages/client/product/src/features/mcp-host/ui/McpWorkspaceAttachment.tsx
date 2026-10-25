import { useWorkspaceResourceTransport } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { createMcpCanvasActivityBridge } from '../application/mcpCanvasActivity';
import { readDesignToolResponse } from '../application/readDesignToolResponse';
import { useMountEffect } from '@repo/shared/react';
import { devTrace } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  isJsonObject,
  McpToolError,
  toolError,
} from '@repo/api-contracts/mcp-host/relay';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { useMcpEditorContext } from '@/features/editor/core/hooks/useMcpEditorContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { startHostSession } from '../application/startHostSession';
import { getClientHost } from '@/platform';
import { withProjectMcpExecution } from '../application/projectMcpExecution';
import { withBrowserMcpExecution } from '../application/browserMcpExecution';
import { CodeProjectWorkspaceAttachment } from '@/features/editor/core/code-projects/CodeProjectWorkspaceAttachment';
import { useBrowserTool } from '@/features/editor/ui/editor/components/useBrowserTool';
import type { BrowserExecute } from '@repo/api-contracts';

export function McpWorkspaceAttachment({
  document,
}: {
  document: WorkspaceDoc;
}) {
  return <WorkspaceAttachment key={document.id} document={document} />;
}
function WorkspaceAttachment({ document }: { document: WorkspaceDoc }) {
  const browser = useBrowserTool(document);
  const mcp = getClientHost().mcp;
  const relayOrigin = mcp?.relayOrigin ?? env.VITE_MCP_RELAY_ORIGIN;
  return (
    <>
      <CodeProjectWorkspaceAttachment document={document} />
      {relayOrigin ? (
        <ConnectedWorkspace
          key={document.id + relayOrigin}
          document={document}
          relayOrigin={relayOrigin}
          resolveRelayOrigin={mcp?.resolveRelayOrigin}
          browser={browser}
        />
      ) : null}
    </>
  );
}
function ConnectedWorkspace({
  document,
  relayOrigin,
  resolveRelayOrigin,
  browser,
}: {
  document: WorkspaceDoc;
  relayOrigin: string;
  resolveRelayOrigin?: () => Promise<string>;
  browser: BrowserExecute | undefined;
}) {
  const { session } = useAuthServices();
  const originFetch = useWorkspaceResourceTransport(document);
  const agent = useOptionalAgentSessionService();
  const sync = useDocumentSync();
  const readEditorContext = useMcpEditorContext(document);
  useMountEffect(() => {
    if (session.getSnapshot().status !== 'authenticated') return;
    const authorized = originFetch ?? createAuthorizedFetch(session);
    const lease = agent?.canvas.acquire(document);
    const activity = createMcpCanvasActivityBridge(lease?.store);
    const request = async (
      input: Record<string, unknown>,
      signal?: AbortSignal,
    ) => {
      if (input.action !== 'release') await sync?.waitForReady(document.id);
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
        const response = await authorized(
          new URL('/rpc/design-tools/execute', env.VITE_API_URL),
          {
            method: 'POST',
            signal,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              ...input,
              editorContext,
              ...(input.action === 'call' ? { activityStream: true } : {}),
            }),
          },
        );
        if (!response.ok) {
          const body: unknown = await response.json();
          const detail =
            isJsonObject(body) && typeof body.message === 'string'
              ? body.message
              : `Crystal tool request failed (${response.status}).`;
          throw new McpToolError(
            response.status >= 500
              ? detail + ' Inspect the document before repeating a write.'
              : detail,
          );
        }
        const result = await readDesignToolResponse(
          response,
          (activity) => working?.receive(activity),
          signal,
          (work) => {
            if (typeof input.connectionId === 'string')
              activity.setWork(input.connectionId, work);
          },
        );
        succeeded = !result.isError;
        return result;
      } finally {
        working?.dispose(!succeeded);
      }
    };
    const close = startHostSession({
      relayOrigin,
      resolveRelayOrigin,
      apiOrigin: env.VITE_API_URL,
      session,
      onStatus: (phase, detail) =>
        devTrace('design-agent.mcp-host', () => ({ phase, detail })),
      execution: withBrowserMcpExecution(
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
                return toolError(
                  error instanceof McpToolError
                    ? error.message
                    : 'The tool could not complete. Inspect the document before repeating a write.',
                );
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
    });
    return () => {
      close();
      activity.dispose();
      lease?.release();
    };
  });
  return null;
}
