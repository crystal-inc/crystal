import { useWorkspaceResourceTransport } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  isJsonObject,
  McpToolError,
  parseHostResult,
  toolError,
} from '@repo/api-contracts/mcp-host/relay';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { useMcpEditorContext } from '@/features/editor/core/hooks/useMcpEditorContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { startHostSession } from '../application/startHostSession';
import { getClientHost } from '@/platform';

export function McpWorkspaceAttachment({
  document,
}: {
  document: WorkspaceDoc;
}) {
  const relayOrigin =
    getClientHost().mcp?.relayOrigin ?? env.VITE_MCP_RELAY_ORIGIN;
  return relayOrigin ? (
    <ConnectedWorkspace
      key={document.id + relayOrigin}
      document={document}
      relayOrigin={relayOrigin}
    />
  ) : null;
}
function ConnectedWorkspace({
  document,
  relayOrigin,
}: {
  document: WorkspaceDoc;
  relayOrigin: string;
}) {
  const { session } = useAuthServices();
  const originFetch = useWorkspaceResourceTransport(document);
  const sync = useDocumentSync();
  const readEditorContext = useMcpEditorContext(document);
  useMountEffect(() => {
    if (session.getSnapshot().status !== 'authenticated') return;
    const authorized = originFetch ?? createAuthorizedFetch(session);
    const request = async (
      input: Record<string, unknown>,
      signal?: AbortSignal,
    ) => {
      if (input.action !== 'release') await sync?.waitForReady(document.id);
      signal?.throwIfAborted();
      const response = await authorized(
        new URL('/rpc/design-tools/execute', env.VITE_API_URL),
        {
          method: 'POST',
          signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...input, editorContext: readEditorContext() }),
        },
      );
      const body: unknown = await response.json();
      if (!response.ok) {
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
      return parseHostResult(body);
    };
    return startHostSession({
      relayOrigin,
      apiOrigin: env.VITE_API_URL,
      session,
      execution: {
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
          await request({
            action: 'release',
            connectionId,
            documentId: document.id,
          });
        },
      },
    });
  });
  return null;
}
