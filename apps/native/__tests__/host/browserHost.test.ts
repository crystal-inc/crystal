import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '@repo/product/platform';
import {
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
} from '@repo/web-capture';
import { createNativeBrowserHost } from '../../src/host/browserHost';
import { CaptureTooLargeError } from '../../src/host/webViewCaptureHost';

vi.mock('@repo/web-capture', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/web-capture')>()),
  capturePage: vi.fn(),
}));

/** The native wire state; the adapter owns `selection` itself. */
const committed: Omit<BrowserState, 'selection'> = {
  url: 'http://localhost:5173/editor',
  title: 'Local app',
  loading: false,
  canGoBack: true,
  canGoForward: false,
  error: null,
  errorUrl: null,
  notice: null,
  focused: true,
  profilePersistent: false,
  documentId: 1,
  picking: false,
};

const PICKED = {
  name: 'Go',
  tag: 'button',
  path: 'main > button',
  rect: { x: 1, y: 2, width: 3, height: 4 },
};

function transport(
  invoke = vi.fn(
    async (_command: string, _args?: Record<string, unknown>) => undefined,
  ),
) {
  const receivers: ((value: unknown) => void)[] = [];
  const host = createNativeBrowserHost(invoke, (onmessage) => {
    receivers.push(onmessage);
    return { onmessage };
  });
  return {
    host,
    invoke,
    send: (value: unknown, index = 0) => receivers[index]!(value),
  };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// Seam: the public BrowserSession plus its platform IPC boundary. No UI tests.
describe('native browser session', () => {
  it('ignores callbacks from failed creation so an unavailable guest cannot appear ready', async () => {
    const native = transport(
      vi.fn(async () => {
        throw new Error('Guest unavailable');
      }),
    );
    const session = native.host.create({ id: 'failed-events' });
    await expect(session.readiness).rejects.toThrow('Guest unavailable');
    native.send({ type: 'state', state: committed });
    expect(session.getSnapshot().error).toBe('Guest unavailable');
    expect(session.getSnapshot().url).toBeNull();
  });
  it('opens only HTTP(S) addresses through the system browser', async () => {
    const open = vi.fn(async (_url: string) => {});
    const host = createNativeBrowserHost(
      async () => {},
      () => ({}),
      open,
    );
    await host.openExternal('http://localhost:5173');
    expect(open).toHaveBeenCalledWith('http://localhost:5173/');
    await expect(host.openExternal('file:///tmp/private')).rejects.toThrow(
      'HTTP',
    );
    expect(open).toHaveBeenCalledOnce();
  });
  it('refuses non-finite and negative browser geometry before crossing the native boundary', async () => {
    const native = transport();
    const session = native.host.create({ id: 'bounds' });
    await session.readiness;
    await session.updateView({ x: 0, y: 50, width: NaN, height: 300 }, true);
    expect(session.getSnapshot().error).toBe('Invalid browser view bounds.');
    await session.updateView({ x: 0, y: 50, width: -1, height: 300 }, true);
    await session.updateView(
      { x: 0, y: 50, width: 400, height: 300, bottomCornerRadius: -12 },
      true,
    );
    await session.updateView(
      { x: 0, y: 50, width: 400, height: 300, bottomCornerRadius: Infinity },
      true,
    );
    expect(native.invoke.mock.calls.map(([name]) => name)).toEqual([
      'browser_create',
    ]);
  });
  it('carries the pane rounding to the native guest', async () => {
    const native = transport();
    const session = native.host.create({ id: 'rounded' });
    await session.readiness;
    await session.updateView(
      { x: 0, y: 50, width: 400, height: 300, bottomCornerRadius: 12 },
      true,
    );
    expect(native.invoke).toHaveBeenCalledWith('browser_update_view', {
      id: 'rounded',
      rect: { x: 0, y: 50, width: 400, height: 300, bottomCornerRadius: 12 },
      visible: true,
    });
  });
  it('hands valid popup addresses and the address shortcut to its owner while rejecting invalid native events', async () => {
    const native = transport();
    const opened = vi.fn();
    const focusAddress = vi.fn();
    const session = native.host.create({
      id: 'popup',
      onOpenUrl: opened,
      onFocusAddress: focusAddress,
    });
    await session.readiness;
    native.send({ type: 'open-url', url: 'https://example.com/child' });
    native.send({ type: 'focus-address' });
    expect(opened).toHaveBeenCalledWith('https://example.com/child');
    expect(focusAddress).toHaveBeenCalledOnce();
    native.send({ type: 'open-url', url: 'javascript:alert(1)' });
    native.send({ type: 'state', state: { ...committed, loading: 'no' } });
    expect(session.getSnapshot().error).toBe('Invalid native browser event.');
    expect(opened).toHaveBeenCalledOnce();
    await session.close();
    native.send({ type: 'focus-address' });
    expect(focusAddress).toHaveBeenCalledOnce();
  });
  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'tauri://localhost',
    'localhost:5173',
    'https://user:secret@example.com/',
  ])(
    'rejects navigation outside full credential-free HTTP(S): %s',
    async (url) => {
      const native = transport();
      const session = native.host.create({ id: 'validation' });
      await session.readiness;
      await session.navigate(url);
      expect(session.getSnapshot().error).toBe(
        'Enter a full HTTP or HTTPS address without credentials.',
      );
      expect(native.invoke.mock.calls.map(([name]) => name)).toEqual([
        'browser_create',
      ]);
    },
  );
  it('refuses an invalid initial address before creating a native guest', async () => {
    const native = transport();
    const session = native.host.create({
      id: 'invalid',
      initialUrl: 'file:///tmp/example',
    });
    await expect(session.readiness).rejects.toThrow('HTTP');
    expect(session.getSnapshot().error).toContain('HTTP');
    await session.close();
    expect(native.invoke).not.toHaveBeenCalled();
  });
  it('reports native creation failure and does not dispatch controls or close for an absent guest', async () => {
    const creating = deferred();
    const native = transport(vi.fn(async () => creating.promise));
    const session = native.host.create({ id: 'unavailable' });
    const ready = expect(session.readiness).rejects.toThrow(
      'WebKit unavailable',
    );
    creating.reject(new Error('WebKit unavailable'));
    await ready;
    expect(session.getSnapshot().error).toBe('WebKit unavailable');
    await session.reload();
    await session.close();
    expect(native.invoke.mock.calls.map(([name]) => name)).toEqual([
      'browser_create',
    ]);
  });
  it('keeps later commands usable after a transport failure and exposes the failure through the session snapshot', async () => {
    const navigating = deferred();
    const invoke = vi.fn(
      async (command: string, _args?: Record<string, unknown>) => {
        if (command === 'browser_navigate') await navigating.promise;
      },
    );
    const native = transport(invoke);
    const session = native.host.create({ id: 'retry' });
    await session.readiness;
    const failed = session.navigate('https://example.com/');
    const retry = session.reload();
    await Promise.resolve();
    expect(invoke).not.toHaveBeenCalledWith(
      'browser_reload',
      expect.anything(),
    );
    navigating.reject(new Error('Network unavailable'));
    await failed;
    expect(session.getSnapshot().error).toBe('Network unavailable');
    expect(session.getSnapshot().errorUrl).toBe('https://example.com/');
    await retry;
    expect(invoke).toHaveBeenCalledWith('browser_reload', { id: 'retry' });
    await session.close();
  });
  it('routes browser controls and visibility to the owning native session without changing its committed URL', async () => {
    const native = transport();
    const session = native.host.create({ id: 'controls' });
    await session.readiness;
    native.send({ type: 'state', state: committed });
    await session.navigate('https://example.com/next');
    await session.back();
    await session.forward();
    await session.reload();
    await session.stop();
    await session.focus();
    await session.updateView({ x: 25, y: 60, width: 400, height: 300 }, false);
    expect(native.invoke.mock.calls.slice(1)).toEqual([
      ['browser_navigate', { id: 'controls', url: 'https://example.com/next' }],
      ['browser_back', { id: 'controls' }],
      ['browser_forward', { id: 'controls' }],
      ['browser_reload', { id: 'controls' }],
      ['browser_stop', { id: 'controls' }],
      ['browser_focus', { id: 'controls' }],
      [
        'browser_update_view',
        {
          id: 'controls',
          rect: { x: 25, y: 60, width: 400, height: 300 },
          visible: false,
        },
      ],
    ]);
    expect(session.getSnapshot().url).toBe('http://localhost:5173/editor');
  });
  it('closing during creation cancels queued navigation and cleans up only after native creation settles', async () => {
    const creating = deferred();
    const invoke = vi.fn(
      async (command: string, _args?: Record<string, unknown>) => {
        if (command === 'browser_create') await creating.promise;
      },
    );
    const native = transport(invoke);
    const popup = vi.fn();
    const session = native.host.create({ id: 'pending', onOpenUrl: popup });
    const navigating = session.navigate('https://example.com/');
    const closing = session.close();
    expect(session.close()).toBe(closing);
    expect(invoke).not.toHaveBeenCalledWith('browser_close', expect.anything());
    creating.resolve();
    await closing;
    await navigating;
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      'browser_create',
      'browser_close',
    ]);
    const final = session.getSnapshot();
    native.send({ type: 'state', state: committed });
    native.send({ type: 'open-url', url: 'https://example.com/popup' });
    expect(session.getSnapshot()).toBe(final);
    expect(popup).not.toHaveBeenCalled();
  });
  it('creates an isolated session and publishes committed engine state without changing snapshot identity on repeated state', async () => {
    const native = transport();
    const session = native.host.create({
      id: 'guest-one',
      initialUrl: 'http://localhost:5173/',
    });
    await session.readiness;
    expect(native.invoke).toHaveBeenCalledWith('browser_create', {
      id: 'guest-one',
      initialUrl: 'http://localhost:5173/',
      onEvent: expect.any(Object),
    });
    const changed = vi.fn();
    session.subscribe(changed);
    native.send({ type: 'state', state: committed });
    const snapshot = session.getSnapshot();
    expect(snapshot).toEqual({ ...committed, selection: null });
    native.send({ type: 'state', state: { ...committed } });
    expect(session.getSnapshot()).toBe(snapshot);
    expect(changed).toHaveBeenCalledOnce();
  });
});

it('loads a local frame document in an isolated embedded guest without a URL or external browser', async () => {
  const native = transport();
  const document = {
    title: 'Frame preview',
    html: '<!doctype html><title>Frame preview</title>',
  };
  const session = native.host.create({
    id: 'frame-preview',
    initialHtml: document,
  });
  await session.readiness;
  expect(native.invoke).toHaveBeenCalledWith(
    'browser_create',
    expect.objectContaining({
      id: 'frame-preview',
      initialUrl: null,
      initialHtml: document,
    }),
  );
  native.send({
    type: 'state',
    state: { ...committed, url: null, previewTitle: 'Frame preview' },
  });
  expect(session.getSnapshot()).toMatchObject({
    url: null,
    previewTitle: 'Frame preview',
    error: null,
  });
  await session.reload();
  expect(native.invoke).toHaveBeenLastCalledWith('browser_reload', {
    id: 'frame-preview',
  });
  await session.close();
  expect(native.invoke).toHaveBeenLastCalledWith('browser_close', {
    id: 'frame-preview',
  });
});

it('rejects ambiguous browser initialization before creating a native guest', async () => {
  const native = transport();
  const session = native.host.create({
    id: 'ambiguous',
    initialUrl: 'https://example.com',
    initialHtml: { html: '<title>Frame</title>', title: 'Frame' },
  });
  await expect(session.readiness).rejects.toThrow('either');
  expect(native.invoke).not.toHaveBeenCalled();
});

describe('native browser picker and capture', () => {
  it('publishes picker selection for the current document only', async () => {
    const native = transport();
    const session = native.host.create({ id: 's1' });
    await session.readiness;
    native.send({
      type: 'state',
      state: { ...committed, documentId: 3, picking: true },
    });
    native.send({ type: 'selection', documentId: 2, selection: PICKED });
    expect(session.getSnapshot().selection).toBeNull();
    native.send({ type: 'selection', documentId: 3, selection: PICKED });
    expect(session.getSnapshot().selection).toEqual(PICKED);
    expect(session.getSnapshot().picking).toBe(true);
    native.send({
      type: 'state',
      state: { ...committed, documentId: 3, picking: false },
    });
    expect(session.getSnapshot().selection).toEqual(PICKED);
    native.send({
      type: 'state',
      state: { ...committed, documentId: 4, picking: false },
    });
    expect(session.getSnapshot().selection).toBeNull();
    native.send({ type: 'selection', documentId: 4, selection: PICKED });
    native.send({ type: 'selection', documentId: 4, selection: null });
    expect(session.getSnapshot().selection).toBeNull();
    expect(session.getSnapshot().error).toBeNull();
  });

  it('clips an oversize picked string instead of failing the session', async () => {
    const native = transport();
    const session = native.host.create({ id: 'long' });
    await session.readiness;
    native.send({ type: 'state', state: { ...committed, documentId: 1 } });
    native.send({
      type: 'selection',
      documentId: 1,
      selection: { ...PICKED, name: 'n'.repeat(600), path: 'x'.repeat(513) },
    });
    expect(session.getSnapshot().error).toBeNull();
    expect(session.getSnapshot().selection).toEqual({
      ...PICKED,
      name: 'n'.repeat(512),
      path: 'x'.repeat(512),
    });
  });

  it.each([
    { type: 'selection', documentId: 1, selection: { ...PICKED, name: 7 } },
    {
      type: 'selection',
      documentId: 1,
      selection: { ...PICKED, rect: { ...PICKED.rect, width: Infinity } },
    },
    { type: 'selection', documentId: -1, selection: null },
    { type: 'state', state: { ...committed, documentId: 1.5 } },
    { type: 'state', state: { ...committed, picking: 'yes' } },
  ])('rejects a malformed picker event: %j', async (event) => {
    const native = transport();
    const session = native.host.create({ id: 'bad' });
    await session.readiness;
    native.send({ type: 'state', state: committed });
    native.send(event);
    expect(session.getSnapshot().error).toBe('Invalid native browser event.');
    expect(session.getSnapshot().selection).toBeNull();
  });

  it('captures through browser_capture and maps failures without throwing', async () => {
    const native = transport();
    const session = native.host.create({ id: 's1' });
    await session.readiness;
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({
        ok: true,
        layerTree: { root: {} },
        warnings: [],
        unresolvedAssets: 2,
      }) as never,
    );
    await expect(session.capture!('selection', 3)).resolves.toEqual({
      ok: true,
      layerTree: { root: {} },
      warnings: [],
      unresolvedAssets: 2,
    });
    expect(native.invoke).toHaveBeenLastCalledWith('browser_capture', {
      id: 's1',
      target: 'selection',
      documentId: 3,
    });
    native.invoke.mockRejectedValueOnce('stale-document');
    await expect(session.capture!('page', 3)).resolves.toEqual({
      ok: false,
      error: 'stale-document',
      message: 'The page changed before it could be captured.',
    });
    native.invoke.mockRejectedValueOnce('capture-timeout');
    await expect(session.capture!('page', 3)).resolves.toMatchObject({
      ok: false,
      error: 'capture-timeout',
    });
    native.invoke.mockRejectedValueOnce('capture-too-large');
    await expect(session.capture!('page', 3)).resolves.toMatchObject({
      ok: false,
      error: 'capture-too-large',
    });
    native.invoke.mockRejectedValueOnce('Browser session is closed');
    await expect(session.capture!('page', 3)).resolves.toEqual({
      ok: false,
      error: 'capture-failed',
      message: 'This page could not be captured.',
    });
    native.invoke.mockResolvedValueOnce('not json' as never);
    await expect(session.capture!('page', 3)).resolves.toMatchObject({
      ok: false,
      error: 'capture-failed',
    });
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({ ok: true, layerTree: {}, warnings: [] }) as never,
    );
    await expect(session.capture!('page', 3)).resolves.toMatchObject({
      ok: false,
      error: 'capture-failed',
    });
    expect(session.getSnapshot().error).toBeNull();
  });

  it('keeps the bundle\'s own failure and message, mapping `failed` to capture-failed', async () => {
    const native = transport();
    const session = native.host.create({ id: 'bundle' });
    await session.readiness;
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({
        ok: false,
        error: 'element-detached',
        message: 'The picked element is gone.',
      }) as never,
    );
    await expect(session.capture!('selection', 1)).resolves.toEqual({
      ok: false,
      error: 'element-detached',
      message: 'The picked element is gone.',
    });
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({ ok: false, error: 'failed', message: 'Boom.' }) as never,
    );
    await expect(session.capture!('page', 1)).resolves.toEqual({
      ok: false,
      error: 'capture-failed',
      message: 'Boom.',
    });
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({ ok: false, error: 'mystery', message: 'x' }) as never,
    );
    await expect(session.capture!('page', 1)).resolves.toMatchObject({
      ok: false,
      error: 'capture-failed',
    });
  });

  it('rejects an array layer tree as a failed capture', async () => {
    const native = transport();
    const session = native.host.create({ id: 'array-tree' });
    await session.readiness;
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({
        ok: true,
        layerTree: [],
        warnings: [],
        unresolvedAssets: 0,
      }) as never,
    );
    await expect(session.capture!('page', 1)).resolves.toEqual({
      ok: false,
      error: 'capture-failed',
      message: 'This page could not be captured.',
    });
  });

  it('replaces an oversized bundle failure message with the generic one', async () => {
    const native = transport();
    const session = native.host.create({ id: 'long-message' });
    await session.readiness;
    native.invoke.mockResolvedValueOnce(
      JSON.stringify({
        ok: false,
        error: 'no-selection',
        message: 'x'.repeat(513),
      }) as never,
    );
    await expect(session.capture!('selection', 1)).resolves.toEqual({
      ok: false,
      error: 'no-selection',
      message: 'This page could not be captured.',
    });
  });

  it('answers unavailable without crossing the boundary when no guest exists', async () => {
    const native = transport();
    const session = native.host.create({ id: 'closed' });
    await session.readiness;
    await session.close();
    await expect(session.capture!('page', 1)).resolves.toMatchObject({
      ok: false,
      error: 'unavailable',
    });
    expect(native.invoke).not.toHaveBeenCalledWith(
      'browser_capture',
      expect.anything(),
    );
  });

  it('hands pill actions of the current document to onAction listeners', async () => {
    const native = transport();
    const session = native.host.create({ id: 'acts' });
    await session.readiness;
    native.send({ type: 'state', state: { ...committed, documentId: 5 } });
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = session.onAction!(first);
    session.onAction!(second);
    native.send({ type: 'action', documentId: 5, action: 'insert' });
    native.send({ type: 'action', documentId: 4, action: 'copy' });
    expect(first.mock.calls).toEqual([['insert']]);
    expect(second.mock.calls).toEqual([['insert']]);
    stopFirst();
    native.send({ type: 'action', documentId: 5, action: 'copy' });
    expect(first.mock.calls).toEqual([['insert']]);
    expect(second.mock.calls).toEqual([['insert'], ['copy']]);
    expect(session.getSnapshot().error).toBeNull();
  });

  it.each([
    { type: 'action', documentId: 1, action: 'clear' },
    { type: 'action', documentId: 1, action: 7 },
    { type: 'action', documentId: 1.5, action: 'copy' },
    { type: 'action', action: 'copy' },
  ])('rejects a malformed action event: %j', async (event) => {
    const native = transport();
    const session = native.host.create({ id: 'bad-act' });
    await session.readiness;
    native.send({ type: 'state', state: committed });
    const listener = vi.fn();
    session.onAction!(listener);
    native.send(event);
    expect(listener).not.toHaveBeenCalled();
    expect(session.getSnapshot().error).toBe('Invalid native browser event.');
  });

  it('keeps a failed picker-busy call out of the browser error state', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'browser_set_picker_busy') throw 'Browser session is closed';
      return undefined;
    });
    const native = transport(invoke);
    const session = native.host.create({ id: 'busy' });
    await session.readiness;
    native.send({ type: 'state', state: committed });
    await expect(session.setPickerBusy!(true)).resolves.toBeUndefined();
    expect(session.getSnapshot().error).toBeNull();
    expect(invoke).toHaveBeenLastCalledWith('browser_set_picker_busy', { id: 'busy', busy: true });
  });

  it('toggles picking and clears the selection through native commands', async () => {
    const native = transport();
    const session = native.host.create({ id: 's1' });
    await session.setPicking!(true);
    expect(native.invoke).toHaveBeenLastCalledWith('browser_set_picking', {
      id: 's1',
      on: true,
    });
    await session.clearSelection!();
    expect(native.invoke).toHaveBeenLastCalledWith('browser_clear_selection', {
      id: 's1',
    });
    await session.setPickerBusy!(true);
    expect(native.invoke).toHaveBeenLastCalledWith('browser_set_picker_busy', {
      id: 's1',
      busy: true,
    });
    await session.setPickerBusy!(false);
    expect(native.invoke).toHaveBeenLastCalledWith('browser_set_picker_busy', {
      id: 's1',
      busy: false,
    });
  });
});

const REQUEST = {
  url: 'https://example.com/pricing',
  viewport: { width: 1440, height: 900, pixelRatio: 2 },
};

/** A native boundary that opens capture sessions `s1`, `s2`, … and records the rest. */
function captureTransport(open?: () => Promise<unknown>) {
  let opened = 0;
  const invoke = vi.fn(
    async (command: string, _args?: Record<string, unknown>) => {
      if (command === 'capture_session_open')
        return open ? open() : `s${++opened}`;
      return undefined;
    },
  );
  const normalizeFont = vi.fn(async () => null);
  const host = createNativeBrowserHost(invoke, () => ({}), undefined, {
    normalizeFont,
  });
  const closed = () =>
    invoke.mock.calls
      .filter(([name]) => name === 'capture_session_close')
      .map(([, args]) => args?.sessionId);
  return { host, invoke, normalizeFont, closed };
}

describe('native page capture', () => {
  const capture = vi.mocked(capturePage);
  beforeEach(() => {
    capture.mockReset();
  });

  it('opens a hidden session at the request viewport, captures from it and closes it', async () => {
    const native = captureTransport();
    const layerTree = { root: { kind: 'frame' } };
    capture.mockResolvedValueOnce({
      layerTree,
      warnings: [{ code: 'PAGE_TRUNCATED' }],
      metrics: {},
    } as never);
    await expect(
      native.host.capturePage!({ ...REQUEST, rootPath: 'main > button' }),
    ).resolves.toEqual({
      ok: true,
      layerTree,
      warnings: [{ code: 'PAGE_TRUNCATED' }],
    });
    expect(native.invoke).toHaveBeenCalledWith('capture_session_open', {
      url: 'https://example.com/pricing',
      width: 1440,
      height: 900,
      pixelRatio: 2,
    });
    expect(capture).toHaveBeenCalledWith(expect.any(Object), {
      viewport: { width: 1440, height: 900, pixelRatio: 2, fullHeight: true },
      root: { path: 'main > button' },
    });
    expect(native.closed()).toEqual(['s1']);
  });

  it('drives the capture through the session it opened', async () => {
    const native = captureTransport();
    capture.mockImplementationOnce(async (host) => {
      await host.readLoadedAsset('https://example.com/a.png', 'Image');
      return { layerTree: {}, warnings: [], metrics: {} } as never;
    });
    await native.host.capturePage!(REQUEST);
    expect(native.invoke).toHaveBeenCalledWith('capture_session_fetch', {
      sessionId: 's1',
      url: 'https://example.com/a.png',
      kind: 'image',
    });
    expect(capture.mock.calls[0]![1]).not.toHaveProperty('root');
  });

  it.each([
    [
      new CaptureRootNotFoundError('gone'),
      'root-not-found',
      "This element isn't on a fresh load of the page.",
    ],
    [new CaptureTimeoutError('slow'), 'capture-timeout', undefined],
    [new CaptureLimitError('big'), 'limit', undefined],
    [
      Object.assign(new Error('capture failed'), {
        cause: new CaptureTooLargeError(),
      }),
      'capture-too-large',
      undefined,
    ],
    [new Error('anything else'), 'capture-failed', undefined],
  ])(
    'maps %s to %s and still closes the session',
    async (thrown, error, message) => {
      const native = captureTransport();
      capture.mockRejectedValueOnce(thrown);
      const result = await native.host.capturePage!(REQUEST);
      expect(result).toMatchObject({ ok: false, error });
      if (message) expect(result).toMatchObject({ message });
      expect(native.closed()).toEqual(['s1']);
    },
  );

  it('answers busy for a third capture while two sessions are open, without opening one', async () => {
    const native = captureTransport();
    const releases: (() => void)[] = [];
    capture.mockImplementation(
      () =>
        new Promise((resolve) =>
          releases.push(() =>
            resolve({ layerTree: {}, warnings: [], metrics: {} } as never),
          ),
        ),
    );
    const first = native.host.capturePage!(REQUEST);
    const second = native.host.capturePage!(REQUEST);
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: false,
      error: 'busy',
    });
    expect(
      native.invoke.mock.calls.filter(([name]) => name === 'capture_session_open'),
    ).toHaveLength(2);
    releases.forEach((release) => release());
    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(second).resolves.toMatchObject({ ok: true });
    // A slot frees up once a capture ends.
    capture.mockResolvedValueOnce({ layerTree: {}, warnings: [], metrics: {} } as never);
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: true,
    });
  });

  it.each([
    ['capture-session-limit', 'busy'],
    ['capture-session-unsupported', 'unavailable'],
    ['navigation-failed:404', 'capture-failed'],
  ])('maps a refused open (%s) to %s without closing anything', async (cause, error) => {
    const native = captureTransport(() => Promise.reject(cause));
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: false,
      error,
    });
    expect(capture).not.toHaveBeenCalled();
    expect(native.closed()).toEqual([]);
  });

  it('refuses an invalid address or an over-budget viewport before opening a session', async () => {
    const native = captureTransport();
    await expect(
      native.host.capturePage!({ ...REQUEST, url: 'file:///etc/passwd' }),
    ).resolves.toMatchObject({ ok: false, error: 'capture-failed' });
    await expect(
      native.host.capturePage!({
        ...REQUEST,
        viewport: { width: 16_000, height: 16_000, pixelRatio: 4 },
      }),
    ).resolves.toMatchObject({ ok: false, error: 'limit' });
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it('opens whole CSS pixels when the pane size is fractional', async () => {
    const native = captureTransport();
    capture.mockResolvedValueOnce({ layerTree: {}, warnings: [], metrics: {} } as never);
    await native.host.capturePage!({
      ...REQUEST,
      viewport: { width: 812.4, height: 640.6, pixelRatio: 2 },
    });
    expect(native.invoke).toHaveBeenCalledWith(
      'capture_session_open',
      expect.objectContaining({ width: 812, height: 641 }),
    );
    expect(capture.mock.calls[0]![1].viewport).toMatchObject({
      width: 812,
      height: 641,
    });
  });

  it('closes the session even when closing reports a failure', async () => {
    const native = captureTransport();
    native.invoke.mockImplementation(async (command: string) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_close') throw 'gone';
      return undefined;
    });
    capture.mockResolvedValueOnce({ layerTree: {}, warnings: [], metrics: {} } as never);
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: true,
    });
  });
});
