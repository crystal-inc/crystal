import type { LocalMcpHostScope } from '@repo/api-contracts/mcp-host/authority';
import { DesignToolRequestSchema } from '@repo/api-contracts/mcp-host/design-tools';
import type { LocalAgentHost } from '@/platform';
import type { HelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import type { LocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { createLeasedLocalAgentHost } from '@/features/agent/local/leasedLocalAgentHost';

const endpoint = 'http://local-agent/rpc/design-tools/execute';

/** A document-bound native transport. A failed call is never replayed through another host. */
export function createLocalMcpExecution(input: {
  host: LocalAgentHost;
  principals: HelperPrincipalLease;
  /** The file this transport serves: every request must name it. */
  scope: LocalMcpHostScope & { readonly documentId: string };
  documents: LocalAgentDocuments;
  assertActive(): void;
}): { fetch(request: Request): Promise<Response>; dispose(): Promise<void> } {
  const lifetime = new AbortController();
  const connections = new Set<string>();
  let closing: Promise<void> | undefined;
  const assertActive = () => {
    lifetime.signal.throwIfAborted();
    input.assertActive();
  };
  const leased = createLeasedLocalAgentHost({
    host: input.host,
    lease: input.principals,
    principalId: input.scope.userId,
    assertActive,
  });
  return {
    async fetch(request) {
      assertActive();
      if (
        request.url !== endpoint ||
        request.method !== 'POST' ||
        request.headers.get('content-type')?.split(';')[0]?.trim() !==
          'application/json'
      )
        throw new Error('Invalid local MCP endpoint.');
      const body = DesignToolRequestSchema.parse(await request.clone().json());
      if (body.documentId !== input.scope.documentId)
        throw new Error('Local MCP document changed.');
      const captured = input.documents.capture(
        body.documentId,
        input.scope.userId,
        input.scope.libraryId,
      );
      const signal = AbortSignal.any([
        request.signal,
        lifetime.signal,
        captured.signal,
      ]);
      signal.throwIfAborted();
      if (body.action !== 'release')
        await input.documents.whenReady(body.documentId, signal, {
          mayWait: body.action === 'describe',
        });
      assertActive();
      captured.assertActive();
      signal.throwIfAborted();
      if (body.action !== 'release') connections.add(body.connectionId);
      const scoped = new Request(request, { signal });
      scoped.headers.set('x-crystal-local-library', input.scope.libraryId);
      const response = await leased.host.fetch(scoped);
      if (body.action === 'release' && response.ok)
        connections.delete(body.connectionId);
      return response;
    },
    dispose() {
      if (closing) return closing;
      lifetime.abort();
      const owned = [...connections];
      connections.clear();
      closing = (async () => {
        // Cleanup has exact connection ownership and must survive account retirement.
        // Do not rebind a retired principal merely to release its working claims.
        await Promise.allSettled(
          owned.map(async (connectionId) => {
            const response = await input.host.fetch(
              new Request(endpoint, {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-crystal-local-library': input.scope.libraryId,
                },
                body: JSON.stringify({
                  action: 'release',
                  documentId: input.scope.documentId,
                  connectionId,
                  editorContext: { pageId: null, selectedIds: [] },
                }),
              }),
            );
            await response.body?.cancel();
          }),
        );
        await leased.release();
      })();
      return closing;
    },
  };
}
