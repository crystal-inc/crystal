import { createNativeLocalAiHost } from '../../../../../../../apps/native/src/host/localAiHost';
import { expect, it, vi } from 'vitest';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import { withBrowserMcpExecution } from '@/features/mcp-host/application/browserMcpExecution';
import type { BrowserHost } from '@/platform/BrowserHost';

const image = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
const placement = { name: 'Example', pageId: 'page-1', rootIds: ['root-1'] };

function fixture({
  captureScreenshot = vi.fn<NonNullable<BrowserHost['captureScreenshot']>>(
    async () => ({ ok: true, image }),
  ),
  placeOnCanvas,
}: {
  captureScreenshot?: BrowserHost['captureScreenshot'];
  placeOnCanvas?: Parameters<
    typeof createBrowserToolExecution
  >[0]['placeOnCanvas'];
} = {}) {
  let allowed = true;
  const assertAccess = vi.fn(() => {
    if (!allowed) throw new Error('workspace-unavailable: access revoked');
  });
  const execute = createBrowserToolExecution({
    assertAccess,
    host: { captureScreenshot },
    ...(placeOnCanvas ? { placeOnCanvas } : {}),
  });
  return {
    execute,
    captureScreenshot,
    assertAccess,
    revoke: () => {
      allowed = false;
    },
  };
}

it('opens and inspects a page hidden at the Insert viewport and returns its screenshot', async () => {
  const f = fixture();
  for (const action of ['open', 'inspect'] as const) {
    await expect(
      f.execute({ action, url: 'https://example.com/pricing' }, `op-${action}`),
    ).resolves.toEqual({
      result: {
        viewId: `op-${action}`,
        url: 'https://example.com/pricing',
        title: 'example.com',
        loading: false,
        visible: false,
        focused: false,
      },
      image,
    });
  }
  expect(f.captureScreenshot).toHaveBeenCalledWith({
    url: 'https://example.com/pricing',
    viewport: { width: 1440, height: 900, pixelRatio: 1 },
    signal: expect.any(AbortSignal),
  });
});

it('reports a failed or unavailable hidden capture as a coded error', async () => {
  const failing = fixture({
    captureScreenshot: async () => ({
      ok: false,
      error: 'unavailable',
      message: 'No capture here.',
    }),
  });
  await expect(
    failing.execute({ action: 'open', url: 'https://example.com' }, 'op'),
  ).rejects.toThrow('unavailable: No capture here.');
  const none = createBrowserToolExecution({ assertAccess() {}, host: {} });
  await expect(
    none({ action: 'open', url: 'https://example.com' }, 'op'),
  ).rejects.toThrow(/^capture-unavailable/);
});

it('checks access before loading and again before returning a capture', async () => {
  const before = fixture();
  before.revoke();
  await expect(
    before.execute({ action: 'open', url: 'https://example.com' }, 'op'),
  ).rejects.toThrow(/^workspace-unavailable/);
  expect(before.captureScreenshot).not.toHaveBeenCalled();

  let finish!: () => void;
  const during = fixture({
    captureScreenshot: () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, image });
      }),
  });
  const pending = during.execute(
    { action: 'open', url: 'https://example.com' },
    'op',
  );
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  during.revoke();
  finish();
  await expect(pending).rejects.toThrow(/^workspace-unavailable/);
});

it('rejects invalid input and a cancelled request before capturing', async () => {
  const f = fixture();
  await expect(
    f.execute({ action: 'screenshot', viewId: 'view' } as never, 'op'),
  ).rejects.toThrow();
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await expect(
    f.execute(
      { action: 'open', url: 'https://example.com' },
      'op',
      controller.signal,
    ),
  ).rejects.toThrow('cancelled');
  expect(f.captureScreenshot).not.toHaveBeenCalled();
});

it('places a page or one of its elements on the canvas without a screenshot', async () => {
  const placeOnCanvas = vi.fn(async () => placement);
  const f = fixture({ placeOnCanvas });
  const url = 'https://example.com/';
  await expect(
    f.execute({ action: 'place_on_canvas', url }, 'page'),
  ).resolves.toEqual({ result: { placed: { url, ...placement } } });
  expect(placeOnCanvas).toHaveBeenLastCalledWith(
    { url },
    expect.any(AbortSignal),
  );
  await f.execute(
    {
      action: 'place_on_canvas',
      url,
      element: { selector: '#pricing' },
      pageId: 'page-2',
    },
    'selector',
  );
  expect(placeOnCanvas).toHaveBeenLastCalledWith(
    { url, selector: '#pricing', pageId: 'page-2' },
    expect.any(AbortSignal),
  );
  expect(f.captureScreenshot).not.toHaveBeenCalled();
});

it('refuses placement where the workspace has no canvas, and abandons one cancelled midway', async () => {
  const none = fixture();
  await expect(
    none.execute(
      { action: 'place_on_canvas', url: 'https://example.com' },
      'op',
    ),
  ).rejects.toThrow(/^canvas-unavailable/);

  const f = fixture({ placeOnCanvas: () => new Promise(() => {}) });
  const controller = new AbortController();
  const pending = f.execute(
    { action: 'place_on_canvas', url: 'https://example.com' },
    'op',
    controller.signal,
  );
  controller.abort(new Error('cancelled'));
  await expect(pending).rejects.toThrow('cancelled');
});

it('passes the screenshot through the MCP browser tool', async () => {
  const f = fixture();
  const port = withBrowserMcpExecution(
    {
      async execute() {
        throw new Error('unexpected base tool call');
      },
    },
    f.execute,
  );
  const response = (await port.execute(
    'browser',
    { action: 'open', url: 'https://example.com' },
    { connectionId: 'connection', signal: new AbortController().signal },
  )) as { content: { type: string }[] };
  expect(response.content.map((part) => part.type)).toEqual(['text', 'image']);
});

it('the local native host runs open through the registered executor and answers 1.0.0 list itself', async () => {
  const f = fixture();
  const invoke = vi.fn(async (command: string) => {
    if (command !== 'local_ai_bind_principal')
      throw new Error(`unexpected broker call: ${command}`);
    return null;
  });
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  host.registerBrowserWorkspace!('workspace', 'owner', f.execute);
  await host.bindPrincipal('owner');
  await expect(
    host.executeBrowserWorkspace!(
      'workspace',
      'owner',
      { action: 'list' },
      'list',
    ),
  ).resolves.toEqual({ result: { views: [] } });
  const opened = await host.executeBrowserWorkspace!(
    'workspace',
    'owner',
    { action: 'open', url: 'https://example.com' },
    'operation',
  );
  expect(opened.image).toEqual(image);
  expect(f.captureScreenshot).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledTimes(1);
});
