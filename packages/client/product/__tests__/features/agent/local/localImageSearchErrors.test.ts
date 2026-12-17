import { ORPCError } from '@orpc/client';
import { LocalAgentEditorErrorSchema } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import { createLocalImageSearchBridge } from '@/features/agent/local/localImageSearchBridge';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { createNativeLocalAgentHost } from '../../../../../../../apps/native/src/host/localAgent';

const apiFailures = [
  ['IMAGE_SEARCH_UNAVAILABLE', 503, 'image-search-unavailable'],
  ['IMAGE_SEARCH_RATE_LIMITED', 429, 'image-search-rate-limited'],
  ['IMAGE_SEARCH_FAILED', 502, 'image-search-failed'],
  ['UNAUTHORIZED', 401, 'image-search-unavailable'],
  ['FORBIDDEN', 403, 'image-search-unavailable'],
  ['INTERNAL_SERVER_ERROR', 500, 'image-search-failed'],
] as const;

/**
 * The editor's half of the helper contract: an image-search request arriving on the live
 * native subscription is answered with a closed `LocalAgentEditorError` code and no upstream
 * body. How the helper turns that answer into the agent's error is crystal-server's to test.
 */
it('answers authenticated image-search errors through one live native subscription', async () => {
  let failure: { code: (typeof apiFailures)[number][0]; status: number };

  let subscription!: { onmessage(value: unknown): void };
  let sequence = 0;
  const answers = new Map<string, { answer?: string; body: string }>();
  const host = createNativeLocalAgentHost(
    async (command, args, options) => {
      if (command === 'local_agent_document_subscribe')
        subscription = (args as Record<string, unknown>)
          .channel as typeof subscription;
      if (command === 'local_agent_editor_response') {
        // The answer is raw JSON bytes; its routing travels in headers.
        const headers = options!.headers;
        answers.set(headers['x-crystal-request-token']!, {
          answer: headers['x-crystal-answer'],
          body: new TextDecoder().decode(args as Uint8Array),
        });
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
  for (const [code, status, expected] of apiFailures) {
    failure = { code, status };
    const requestToken = `search-${code}`;
    subscription.onmessage({
      version: 1,
      requestId: 'subscription',
      sequence: sequence++,
      payload: {
        kind: 'editor-request',
        requestToken,
        ownerId: 'raw-agent-turn',
        request: { op: 'image-search', documentId: 'document', query: 'gym' },
      },
    });
    await vi.waitFor(() => expect(answers.has(requestToken), code).toBe(true));
    const { answer, body } = answers.get(requestToken)!;
    expect(answer, code).toBe('error');
    expect(LocalAgentEditorErrorSchema.parse(JSON.parse(body)).code, code).toBe(
      expected,
    );
    expect(body, code).not.toContain('private upstream body');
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
