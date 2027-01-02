import { vi } from 'vitest';
import {
  historyBeforeCopyHeaders,
  isHistoryBeforeCopy,
  type AgentSessionModelOption,
  type AgentSessionSummary,
} from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';

export const DEVICE_MODEL: AgentSessionModelOption = {
  id: 'device:claude-code:sonnet',
  displayName: 'Claude Code',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};

/** The helper's answer, which confirms a chat read before the copy of its file. */
export const answerFromHelper = (request: Request, json: unknown) =>
  Response.json(
    { json },
    {
      headers: isHistoryBeforeCopy(request.headers)
        ? historyBeforeCopyHeaders
        : {},
    },
  );

/**
 * A helper whose agent router answers the oRPC procedures the panel uses, in the
 * RPC wire shape, and refuses every request until a principal is bound (as the
 * helper does).
 */
export function fakeLocalAgentHost(documentId: string) {
  const order: string[] = [];
  let principal: string | null = null;
  let opened = false;
  const summary: AgentSessionSummary = {
    sessionId: 'local-session',
    documentId,
    model: { id: DEVICE_MODEL.id, executionLocation: 'device' },
    title: null,
    lastTurn: null,
    createdAt: '2026-10-30T10:00:00.000Z',
  };
  const routes: Record<string, unknown> = {
    listModels: { models: [DEVICE_MODEL] },
    listSessions: { sessions: [] },
    createSession: summary,
    sendMessage: { turnId: 'turn-1' },
  };
  const host = {
    bindPrincipal: vi.fn(async (id: string | null) => {
      order.push(`bind:${id}`);
      principal = id;
    }),
    fetch: vi.fn(async (request: Request) => {
      const procedure = new URL(request.url).pathname.split('/').pop()!;
      order.push(`rpc:${procedure}`);
      if (!principal)
        return Response.json(
          {
            json: {
              defined: false,
              code: 'UNAVAILABLE',
              status: 503,
              message: 'unbound',
            },
          },
          { status: 503 },
        );
      return answerFromHelper(request, routes[procedure] ?? {});
    }),
    openDocument: vi.fn(async () => {
      order.push('open');
      opened = true;
    }),
    pushEditorUpdate: vi.fn(async () => {}),
    syncDocument: vi.fn(async (): Promise<Uint8Array> => {
      order.push('sync');
      if (!opened)
        throw Object.assign(new Error('LOCAL_AGENT_NOT_OPEN'), {
          code: 'NOT_OPEN',
        });
      return new Uint8Array([0]);
    }),
    closeDocument: vi.fn(async () => {
      opened = false;
    }),
    subscribeAgentUpdates: vi.fn(() => () => undefined),
    handleEditorRequests: vi.fn<LocalAgentHost['handleEditorRequests']>(
      () => () => undefined,
    ),
  } satisfies LocalAgentHost;
  return { host, order };
}
