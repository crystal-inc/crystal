import { ORPCError } from '@orpc/client';
import { LocalAgentEditorErrorSchema } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import { createLocalImageSearchBridge } from '@/features/agent/local/localImageSearchBridge';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { createNativeLocalAgentHost } from '../../../../../../../apps/native/src/host/localAgent';
import {
  createEditorRequests,
  scopeEditorRequests,
} from '../../../../../../../apps/server/src/local-agent/editor/editor-requests';
import { createLocalImageSearch } from '../../../../../../../apps/server/src/local-agent/images/local-image-search';

const apiFailures = [
  ['IMAGE_SEARCH_UNAVAILABLE', 503, 'image-search-unavailable'],
  ['IMAGE_SEARCH_RATE_LIMITED', 429, 'image-search-rate-limited'],
  ['IMAGE_SEARCH_FAILED', 502, 'image-search-failed'],
  ['UNAUTHORIZED', 401, 'image-search-unavailable'],
  ['FORBIDDEN', 403, 'image-search-unavailable'],
  ['INTERNAL_SERVER_ERROR', 500, 'image-search-failed'],
] as const;

it('preserves authenticated errors through one live native subscription', async () => {
  let failure: { code: (typeof apiFailures)[number][0]; status: number };

  let subscription!: { onmessage(value: unknown): void };
  let sequence = 0;
  const host = createNativeLocalAgentHost(
    async (command, args, options) => {
      if (command === 'local_agent_document_subscribe')
        subscription = (args as Record<string, unknown>)
          .channel as typeof subscription;
      if (command === 'local_agent_editor_response') {
        // The answer is raw JSON bytes; its routing travels in headers.
        const headers = options!.headers;
        const value: unknown = JSON.parse(
          new TextDecoder().decode(args as Uint8Array),
        );
        const isError = headers['x-crystal-answer'] === 'error';
        broker.respond(
          headers['x-crystal-request-token']!,
          isError ? null : value,
          isError ? LocalAgentEditorErrorSchema.parse(value) : null,
        );
      }
    },
    (onmessage) => ({ onmessage }),
  );
  host.subscribeAgentUpdates(() => {});
  const bridge = createLocalImageSearchBridge({
    api: {
      imageSearch: {
        search: async () => {
          throw new ORPCError(failure.code, {
            status: failure.status,
            message: 'private upstream body must not reach the agent',
          });
        },
      },
    },
    assertActive() {},
    hasLocalDocument: () => true,
    signal: new AbortController().signal,
  });
  host.handleEditorRequests((request, signal) => {
    if (request.op !== 'image-search')
      throw new Error('Unexpected editor operation');
    return bridge(request, signal);
  });
  const broker = createEditorRequests((payload) => {
    subscription.onmessage({
      version: 1,
      requestId: 'subscription',
      sequence: sequence++,
      payload,
    });
    return true;
  });
  const images = createLocalImageSearch({
    requests: scopeEditorRequests(broker, 'raw-agent-turn'),
    documentId: () => 'document',
    stock: { put: async () => {}, read: async () => null },
    download: async () => {
      throw new Error('Unexpected download');
    },
  });
  try {
    for (const [code, status, expected] of apiFailures) {
      failure = { code, status };
      const error = await images
        .search({ query: 'gym', count: 1 })
        .catch((reason: unknown) => reason);
      expect(error, code).toMatchObject({ code: expected, message: expected });
      expect(String(error), code).not.toContain('private upstream body');
    }
  } finally {
    broker.clear('test ended');
  }
});

it.each([401, 403])(
  'keeps existing authentication recovery for image-search HTTP %s',
  async (status) => {
    const authorization = {
      credential: 'test-proof',
      credentials: 'omit' as const,
      headers: {},
    };
    const reauthorize = vi.fn(async () => ({
      ...authorization,
      credential: 'next-test-proof',
    }));
    const invalidate = vi.fn();
    const send = vi.fn(async () => new Response(null, { status: 200 }));
    send.mockResolvedValueOnce(new Response(null, { status }));
    const fetch = createAuthorizedFetch(
      {
        getRequestAuthorization: async () => authorization,
        reauthorize,
        invalidate,
      },
      { fetch: send },
    );
    const response = await fetch('https://api.test/rpc/imageSearch/search', {
      method: 'POST',
      body: '{}',
    });
    expect(response.status).toBe(status === 401 ? 200 : 403);
    expect(reauthorize).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    expect(send).toHaveBeenCalledTimes(status === 401 ? 2 : 1);
    expect(invalidate).not.toHaveBeenCalled();
  },
);
