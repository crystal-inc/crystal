import { expect, it, vi } from 'vitest';
import { capturePage } from '@repo/web-capture';
import { createNativeBrowserHost } from '../../src/host/browserHost';
import { createNativeLocalAgentHost } from '../../src/host/localAgent';

vi.mock('@repo/web-capture', async (original) => ({
  ...(await original<typeof import('@repo/web-capture')>()),
  capturePage: vi.fn(),
}));

it('closes its hidden capture on turn cancellation while the editor subscription stays active', async () => {
  const channels: { onmessage(value: unknown): void }[] = [];
  const invoke = vi.fn(
    async (command: string, args: Record<string, unknown> = {}) => {
      if (args.channel)
        channels.push(args.channel as { onmessage(value: unknown): void });
      if (command === 'capture_session_open') return 'hidden';
      return undefined;
    },
  );
  const local = createNativeLocalAgentHost(invoke, (onmessage) => ({
    onmessage,
  }));
  const browser = createNativeBrowserHost(invoke, () => ({}), undefined, {
    normalizeFont: async () => null,
  });
  vi.mocked(capturePage).mockImplementationOnce(() => new Promise(() => {}));
  local.subscribeAgentUpdates(() => {});
  local.handleEditorRequests(async (request, signal) => {
    await browser.capturePage!({
      url: 'https://example.com',
      viewport: { width: 1440, height: 900, pixelRatio: 1 },
      screenshot: { maxHeightPx: 4096 },
      signal,
    });
    signal.throwIfAborted();
    return {
      op: 'capture-page',
      crystal: '<Crystal />',
      screenshot: null,
      warnings: [],
    };
  });
  await vi.waitFor(() => expect(channels).toHaveLength(1));
  const deliver = (sequence: number, payload: unknown) =>
    channels[0]!.onmessage({ version: 1, requestId: 'sub', sequence, payload });
  deliver(0, {
    kind: 'editor-request',
    requestToken: 'turn-capture',
    request: {
      op: 'capture-page',
      documentId: 'doc',
      url: 'https://example.com',
    },
  });
  await vi.waitFor(() => expect(capturePage).toHaveBeenCalled());
  deliver(1, { kind: 'editor-request-cancel', requestToken: 'turn-capture' });
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('capture_session_close', {
      sessionId: 'hidden',
    }),
  );
  deliver(2, { kind: 'editor-request-cancel', requestToken: 'turn-capture' });
  expect(
    invoke.mock.calls.filter(([name]) => name === 'capture_session_close'),
  ).toHaveLength(1);
  expect(
    invoke.mock.calls.filter(
      ([name]) => name === 'local_agent_document_subscribe',
    ),
  ).toHaveLength(1);
  expect(
    invoke.mock.calls.filter(
      ([name]) => name === 'local_agent_editor_response',
    ),
  ).toHaveLength(0);
});
