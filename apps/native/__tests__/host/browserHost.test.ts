import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '@repo/product/platform';
import {
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  preparePageCapture,
} from '@repo/web-capture';
import { createNativeBrowserHost } from '../../src/host/browserHost';
import { CaptureTooLargeError } from '@repo/web-capture/hosts/webview';

vi.mock('@repo/web-capture', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/web-capture')>()),
  capturePage: vi.fn(),
  preparePageCapture: vi.fn(),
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
      occlusions: [],
      rect: { x: 0, y: 50, width: 400, height: 300, bottomCornerRadius: 12 },
      visible: true,
    });
  });
  it('passes the Space preview scale to the native browser', async () => {
    const native = transport();
    const session = native.host.create({ id: 'space' });
    await session.readiness;
    const rect = { x: 0, y: 50, width: 200, height: 150 };
    await session.updateView({ ...rect, contentScale: 0.25 }, true);
    expect(native.invoke).toHaveBeenCalledWith('browser_update_view', {
      id: 'space',
      occlusions: [],
      rect,
      visible: true,
      pageZoom: 0.25,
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
          occlusions: [],
          rect: { x: 25, y: 60, width: 400, height: 300 },
          visible: false,
        },
      ],
    ]);
    expect(session.getSnapshot().url).toBe('http://localhost:5173/editor');
  });
  it('rejects unconfirmed native closure and retries it while keeping the session terminal', async () => {
    const failed = deferred();
    let attempts = 0;
    const native = transport(
      vi.fn(async (command: string) => {
        if (command === 'browser_close' && ++attempts === 1)
          await failed.promise;
        return undefined;
      }),
    );
    const session = native.host.create({ id: 'retry-close' });
    await session.readiness;
    const closing = session.close();
    expect(session.close()).toBe(closing);
    const rejected = expect(closing).rejects.toThrow('Native guest still open');
    failed.reject(new Error('Native guest still open'));
    await rejected;
    expect(session.getSnapshot().error).toBe('Native guest still open');
    await session.navigate('http://localhost:5173/after-close');
    expect(
      native.invoke.mock.calls.some(([name]) => name === 'browser_navigate'),
    ).toBe(false);
    await session.close();
    await session.close();
    expect(attempts).toBe(2);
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

describe('native browser picker', () => {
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

  it('bounds an oversize picked string instead of failing the session', async () => {
    const native = transport();
    const session = native.host.create({ id: 'long' });
    await session.readiness;
    native.send({ type: 'state', state: { ...committed, documentId: 1 } });
    native.send({
      type: 'selection',
      documentId: 1,
      selection: {
        ...PICKED,
        name: 'n'.repeat(600),
        path: `${'x'.repeat(300)} > div:nth-of-type(3) > ${'y'.repeat(300)}`,
      },
    });
    expect(session.getSnapshot().error).toBeNull();
    // A path loses whole leading parts, never part of one.
    expect(session.getSnapshot().selection).toEqual({
      ...PICKED,
      name: 'n'.repeat(512),
      path: `div:nth-of-type(3) > ${'y'.repeat(300)}`,
    });
    native.send({
      type: 'selection',
      documentId: 1,
      selection: { ...PICKED, path: 'z'.repeat(513) },
    });
    // Nothing fits: a selector that matches nothing, never '' (the whole page).
    expect(session.getSnapshot().selection?.path).toBe(':not(*)');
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
      if (command === 'browser_set_picker_busy')
        throw 'Browser session is closed';
      return undefined;
    });
    const native = transport(invoke);
    const session = native.host.create({ id: 'busy' });
    await session.readiness;
    native.send({ type: 'state', state: committed });
    await expect(session.setPickerBusy!(true)).resolves.toBeUndefined();
    expect(session.getSnapshot().error).toBeNull();
    expect(invoke).toHaveBeenLastCalledWith('browser_set_picker_busy', {
      id: 'busy',
      busy: true,
    });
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

describe('native page host lookup', () => {
  it('answers what native says of the name, and unknown for anything else', async () => {
    for (const [answer, expected] of [
      ['resolves', 'resolves'],
      ['unresolvable', 'unresolvable'],
      ['unknown', 'unknown'],
      ['maybe', 'unknown'],
      [undefined, 'unknown'],
    ] as const) {
      const native = transport(vi.fn(async () => answer));
      await expect(
        native.host.resolvePageHost!('https://missing.example'),
      ).resolves.toBe(expected);
      expect(native.invoke).toHaveBeenCalledWith('browser_resolve_host', {
        url: 'https://missing.example',
      });
    }
  });

  it('never rejects when the command fails', async () => {
    const native = transport(
      vi.fn(async () => {
        throw 'not allowed';
      }),
    );
    await expect(
      native.host.resolvePageHost!('https://example.com'),
    ).resolves.toBe('unknown');
  });
});

describe('native page capture', () => {
  const capture = vi.mocked(capturePage);
  beforeEach(() => {
    capture.mockReset();
  });

  const importView = {
    url: 'http://127.0.0.1:5173/orders/42',
    name: 'Order 42 · Return',
    viewport: { width: 390, height: 840 },
    steps: [{ action: 'click' as const, selector: '#return' }],
    expect: { selector: '[role="dialog"]', text: 'Return request' },
  };
  const expectedDocument = { href: importView.url, timeOrigin: 123 };
  const importedCapture = {
    layerTree: {
      root: {
        kind: 'frame' as const,
        name: 'Order',
        rect: { x: 0, y: 0, width: 390, height: 840 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [],
      },
      assets: [],
    },
    warnings: [],
    metrics: {
      layerNodes: 1,
      assets: 0,
      fonts: 0,
      pageHeight: 840,
      elapsedMs: 0,
    },
  };

  it('replays and verifies in the same isolated session used to extract the editable view', async () => {
    const native = captureTransport();
    const actions: string[] = [];
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_evaluate') {
        expect(args?.sessionId).toBe('s1');
        const argument = JSON.parse(String(args?.argJson));
        if (argument?.step) {
          expect(argument.origin).toBe('http://127.0.0.1:5173');
          actions.push(argument.step.action);
          return JSON.stringify(expectedDocument);
        }
        actions.push('extract');
        return 'null';
      }
    });
    capture.mockImplementationOnce(async (host) => {
      await host.evaluate(() => null, null);
      return importedCapture;
    });
    await expect(
      native.host.captureImportView!(importView),
    ).resolves.toMatchObject({
      ok: true,
    });
    expect(native.invoke).toHaveBeenNthCalledWith(1, 'capture_session_open', {
      url: importView.url,
      width: 390,
      height: 840,
      pixelRatio: 1,
      isolatedImport: true,
    });
    expect(actions).toEqual(['click', 'expect', 'extract', 'expect']);
    expect(capture.mock.calls[0]?.[1].viewport.fullHeight).toBe(false);
    expect(native.closed()).toEqual(['s1']);
  });

  it('uses the full page only for a view explicitly requesting that area', async () => {
    const native = captureTransport();
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_evaluate') {
        expect(JSON.parse(String(args?.argJson)).viewportOnly).toBe(false);
        return JSON.stringify(expectedDocument);
      }
    });
    capture.mockResolvedValueOnce(importedCapture);
    await expect(
      native.host.captureImportView!({
        ...importView,
        area: 'page',
        steps: [],
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(capture.mock.calls[0]?.[1].viewport.fullHeight).toBe(true);
    expect(native.closed()).toEqual(['s1']);
  });

  it('reports a missing expected state without importing and releases the session', async () => {
    const native = captureTransport();
    native.invoke.mockImplementation(async (command) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_evaluate') return '"not-found"';
    });
    await expect(
      native.host.captureImportView!({ ...importView, steps: [] }),
    ).resolves.toMatchObject({
      ok: false,
      message: 'The expected view did not appear (not-found).',
    });
    expect(capture).not.toHaveBeenCalled();
    expect(native.closed()).toEqual(['s1']);
  });

  it('discards a capture if the document was replaced during extraction', async () => {
    const native = captureTransport();
    let timeOrigin = expectedDocument.timeOrigin;
    native.invoke.mockImplementation(async (command) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_evaluate')
        return JSON.stringify({
          ...expectedDocument,
          timeOrigin: timeOrigin++,
        });
    });
    capture.mockResolvedValueOnce(importedCapture);
    await expect(
      native.host.captureImportView!({ ...importView, steps: [] }),
    ).resolves.toMatchObject({
      ok: false,
      message: 'The expected view changed during capture.',
    });
    expect(native.closed()).toEqual(['s1']);
  });

  it('refuses a nonlocal project URL before opening an isolated browser', async () => {
    const native = captureTransport();
    await expect(
      native.host.captureImportView!({ ...importView, url: REQUEST.url }),
    ).resolves.toMatchObject({ ok: false });
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it('captures localhost pixels and closes the hidden session without importing the page', async () => {
    const native = captureTransport();
    native.invoke.mockImplementation(async (command) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_snapshot')
        return 'data:image/png;base64,aGVsbG8=';
      return undefined;
    });
    await expect(
      native.host.captureScreenshot!({
        ...REQUEST,
        url: 'http://localhost:5173',
      }),
    ).resolves.toEqual({
      ok: true,
      image: { mediaType: 'image/png', base64: 'aGVsbG8=' },
    });
    expect(native.invoke.mock.calls).toEqual([
      [
        'capture_session_open',
        { url: 'http://localhost:5173/', ...REQUEST.viewport },
      ],
      [
        'capture_session_snapshot',
        {
          sessionId: 's1',
          rect: { x: 0, y: 0, width: 1440, height: 900 },
        },
      ],
      ['capture_session_close', { sessionId: 's1' }],
    ]);
    expect(capture).not.toHaveBeenCalled();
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
      native.host.capturePage!({
        ...REQUEST,
        rootPath: 'main > button',
        rootTag: 'button',
      }),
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
      limits: DEFAULT_CAPTURE_LIMITS,
      probeControls: false,
      root: { path: 'main > button', tag: 'button' },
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
      native.invoke.mock.calls.filter(
        ([name]) => name === 'capture_session_open',
      ),
    ).toHaveLength(2);
    releases.forEach((release) => release());
    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(second).resolves.toMatchObject({ ok: true });
    // A slot frees up once a capture ends.
    capture.mockResolvedValueOnce({
      layerTree: {},
      warnings: [],
      metrics: {},
    } as never);
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: true,
    });
  });

  it.each([
    ['capture-session-limit', 'busy'],
    ['capture-session-unsupported', 'unavailable'],
    ['navigation-failed:404', 'capture-failed'],
    ['navigation-failed:timeout', 'capture-timeout'],
  ])(
    'maps a refused open (%s) to %s without closing anything',
    async (cause, error) => {
      const native = captureTransport(() => Promise.reject(cause));
      await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
        ok: false,
        error,
      });
      expect(capture).not.toHaveBeenCalled();
      expect(native.closed()).toEqual([]);
    },
  );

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
    capture.mockResolvedValueOnce({
      layerTree: {},
      warnings: [],
      metrics: {},
    } as never);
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
    capture.mockResolvedValueOnce({
      layerTree: {},
      warnings: [],
      metrics: {},
    } as never);
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: true,
    });
  });
});

describe("native page capture under a caller's signal", () => {
  const capture = vi.mocked(capturePage);
  beforeEach(() => {
    capture.mockReset();
  });

  it('answers cancelled, and closes the session, when the signal ends the capture', async () => {
    const native = captureTransport();
    capture.mockImplementationOnce(
      (_host, options) =>
        new Promise((_resolve, reject) =>
          options.signal!.addEventListener('abort', () =>
            reject(options.signal!.reason),
          ),
        ),
    );
    const controller = new AbortController();
    const result = native.host.capturePage!({
      ...REQUEST,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(capture).toHaveBeenCalled());
    controller.abort();
    await expect(result).resolves.toMatchObject({
      ok: false,
      error: 'cancelled',
    });
    expect(native.closed()).toEqual(['s1']);
  });

  it('closes a page that finishes loading after its capture was cancelled, capturing nothing', async () => {
    const opening = deferred();
    const native = captureTransport(() => opening.promise.then(() => 's1'));
    const controller = new AbortController();
    const result = native.host.capturePage!({
      ...REQUEST,
      signal: controller.signal,
    });
    controller.abort();
    opening.resolve();
    await expect(result).resolves.toMatchObject({
      ok: false,
      error: 'cancelled',
    });
    expect(capture).not.toHaveBeenCalled();
    expect(native.closed()).toEqual(['s1']);
  });

  it('opens nothing for a capture cancelled before it began', async () => {
    const native = captureTransport();
    const controller = new AbortController();
    controller.abort();
    await expect(
      native.host.capturePage!({ ...REQUEST, signal: controller.signal }),
    ).resolves.toMatchObject({ ok: false, error: 'cancelled' });
    expect(native.invoke).not.toHaveBeenCalled();
  });
});

describe('native prepared page', () => {
  const prepare = vi.mocked(preparePageCapture);
  const capture = vi.mocked(capturePage);
  const captureRoot = vi.fn();
  beforeEach(() => {
    prepare.mockReset();
    capture.mockReset();
    captureRoot.mockReset();
    prepare.mockResolvedValue({ warnings: [], captureRoot });
  });
  const PREPARE = {
    url: 'https://example.com/pricing',
    viewport: { width: 812.4, height: 640.6, pixelRatio: 2 },
  };

  it('declares the two sessions native allows', () => {
    expect(captureTransport().host.maxCaptureSessions).toBe(2);
  });

  it('prepares one hidden load, at whole pixels, and captures element after element from it', async () => {
    const native = captureTransport();
    const opened = await native.host.prepareCapture!(PREPARE);
    if (!opened.ok) throw new Error(opened.message);
    expect(prepare).toHaveBeenCalledWith(expect.any(Object), {
      viewport: { width: 812, height: 641, pixelRatio: 2, fullHeight: true },
      limits: DEFAULT_CAPTURE_LIMITS,
      probeControls: false,
    });
    captureRoot.mockResolvedValueOnce({
      layerTree: { a: 1 },
      warnings: [],
      metrics: {},
    });
    captureRoot.mockResolvedValueOnce({
      layerTree: { b: 2 },
      warnings: [],
      metrics: {},
    });
    await expect(
      opened.prepared.captureRoot({ path: 'main > a', tag: 'a' }),
    ).resolves.toEqual({ ok: true, layerTree: { a: 1 }, warnings: [] });
    await expect(
      opened.prepared.captureRoot({ path: 'main > b' }),
    ).resolves.toEqual({ ok: true, layerTree: { b: 2 }, warnings: [] });
    expect(captureRoot.mock.calls.map(([root]) => root)).toEqual([
      { path: 'main > a', tag: 'a' },
      { path: 'main > b' },
    ]);
    expect(
      native.invoke.mock.calls.filter(
        ([name]) => name === 'capture_session_open',
      ),
    ).toHaveLength(1);
    expect(native.closed()).toEqual([]);
  });

  it('holds its session until closed, then answers expired', async () => {
    const native = captureTransport();
    const first = await native.host.prepareCapture!(PREPARE);
    const second = await native.host.prepareCapture!(PREPARE);
    if (!first.ok || !second.ok) throw new Error('not prepared');
    // Both sessions are held: a capture finds none.
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: false,
      error: 'busy',
    });
    await first.prepared.close();
    await first.prepared.close();
    expect(native.closed()).toEqual(['s1']);
    await expect(
      first.prepared.captureRoot({ path: 'main' }),
    ).resolves.toMatchObject({ ok: false, error: 'expired' });
    capture.mockResolvedValueOnce({
      layerTree: {},
      warnings: [],
      metrics: {},
    } as never);
    await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
      ok: true,
    });
    await second.prepared.close();
  });

  it('answers expired once the session itself has closed, and lets it go', async () => {
    const native = captureTransport();
    const opened = await native.host.prepareCapture!(PREPARE);
    if (!opened.ok) throw new Error(opened.message);
    captureRoot.mockRejectedValueOnce(
      Object.assign(new Error('capture failed'), {
        cause: new Error('capture-session-closed'),
      }),
    );
    await expect(
      opened.prepared.captureRoot({ path: 'main' }),
    ).resolves.toMatchObject({ ok: false, error: 'expired' });
    expect(native.closed()).toEqual(['s1']);
  });

  it('maps an element capture failure as a page capture does, keeping the page', async () => {
    const native = captureTransport();
    const opened = await native.host.prepareCapture!(PREPARE);
    if (!opened.ok) throw new Error(opened.message);
    captureRoot.mockRejectedValueOnce(new CaptureRootNotFoundError('gone'));
    await expect(
      opened.prepared.captureRoot({ path: 'aside' }),
    ).resolves.toMatchObject({
      ok: false,
      error: 'root-not-found',
      message: "This element isn't on a fresh load of the page.",
    });
    expect(native.closed()).toEqual([]);
    await opened.prepared.close();
  });

  it('releases the session of a preparation that failed', async () => {
    const native = captureTransport();
    prepare.mockRejectedValueOnce(new CaptureTimeoutError('slow'));
    await expect(native.host.prepareCapture!(PREPARE)).resolves.toMatchObject({
      ok: false,
      error: 'capture-timeout',
    });
    expect(native.closed()).toEqual(['s1']);
  });

  it('answers cancelled, and closes the session, when the signal ends as preparation finishes', async () => {
    const native = captureTransport();
    const controller = new AbortController();
    prepare.mockImplementationOnce(async () => {
      controller.abort();
      return { warnings: [], captureRoot };
    });
    await expect(
      native.host.prepareCapture!({ ...PREPARE, signal: controller.signal }),
    ).resolves.toMatchObject({ ok: false, error: 'cancelled' });
    expect(native.closed()).toEqual(['s1']);
  });

  it('answers cancelled for an element capture its owner closed the page under', async () => {
    const native = captureTransport();
    const opened = await native.host.prepareCapture!(PREPARE);
    if (!opened.ok) throw new Error(opened.message);
    let fail!: (cause: unknown) => void;
    captureRoot.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (fail = reject)),
    );
    const pick = opened.prepared.captureRoot({ path: 'main' });
    await vi.waitFor(() => expect(captureRoot).toHaveBeenCalled());
    await opened.prepared.close();
    // Closing the session ends the capture under way, as native does.
    fail(
      Object.assign(new Error('capture failed'), {
        cause: new Error('capture-session-closed'),
      }),
    );
    await expect(pick).resolves.toMatchObject({
      ok: false,
      error: 'cancelled',
    });
    await expect(
      opened.prepared.captureRoot({ path: 'main' }),
    ).resolves.toMatchObject({ ok: false, error: 'expired' });
  });

  it.each([
    'capture-session-closed',
    'evaluate-timeout',
    'evaluate-failed:gone',
  ])(
    'lets the page go, answering expired, when the keep-alive meets %s',
    async (cause) => {
      vi.useFakeTimers();
      try {
        const native = captureTransport();
        const opened = await native.host.prepareCapture!(PREPARE);
        if (!opened.ok) throw new Error(opened.message);
        native.invoke.mockImplementation(async (command) => {
          if (command === 'capture_session_evaluate') throw cause;
          return undefined;
        });
        await vi.advanceTimersByTimeAsync(30_000);
        expect(native.closed()).toEqual(['s1']);
        await expect(
          opened.prepared.captureRoot({ path: 'main' }),
        ).resolves.toMatchObject({ ok: false, error: 'expired' });
        expect(captureRoot).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('runs the keep-alive between element captures, never during one', async () => {
    vi.useFakeTimers();
    try {
      const native = captureTransport();
      const opened = await native.host.prepareCapture!(PREPARE);
      if (!opened.ok) throw new Error(opened.message);
      const pings = () =>
        native.invoke.mock.calls.filter(
          ([name, args]) =>
            name === 'capture_session_evaluate' &&
            args?.source === '() => null',
        ).length;
      let finish!: (value: unknown) => void;
      captureRoot.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)),
      );
      const pick = opened.prepared.captureRoot({ path: 'main' });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pings()).toBe(0);
      finish({ layerTree: {}, warnings: [], metrics: {} });
      await pick;
      await vi.advanceTimersByTimeAsync(0);
      expect(pings()).toBe(1);
      await opened.prepared.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a held page open past native's idle close, and stops once closed", async () => {
    vi.useFakeTimers();
    try {
      const native = captureTransport();
      const opened = await native.host.prepareCapture!(PREPARE);
      if (!opened.ok) throw new Error(opened.message);
      const pings = () =>
        native.invoke.mock.calls.filter(
          ([name, args]) =>
            name === 'capture_session_evaluate' &&
            args?.source === '() => null',
        ).length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pings()).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pings()).toBe(2);
      await opened.prepared.close();
      await vi.advanceTimersByTimeAsync(90_000);
      expect(pings()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

it.each(['image/png', 'image/jpeg'] as const)(
  'captures the actual guest viewport as %s without opening a separate page',
  async (mediaType) => {
    const png = `data:${mediaType};base64,iVBORw0KGgo=`;
    const native = transport(
      vi.fn(async (command: string) =>
        command === 'browser_screenshot' ? png : undefined,
      ),
    );
    const session = native.host.create({
      id: 'actual-guest',
      initialUrl: committed.url,
    });
    await session.readiness;
    native.send({ type: 'state', state: committed });
    await session.updateView({ x: 0, y: 0, width: 800, height: 600 }, true);
    expect(session.screenshot).toBeTypeOf('function');
    const image = await session.screenshot!();
    expect(image).toEqual({ mediaType, base64: 'iVBORw0KGgo=' });
    expect(
      native.invoke.mock.calls.filter(([name]) => name === 'browser_create'),
    ).toHaveLength(1);
    expect(native.invoke).toHaveBeenCalledWith('browser_screenshot', {
      id: 'actual-guest',
      captureId: expect.any(String),
      options: {},
    });
  },
);

it('rejects a viewport image when the guest navigated during its capture', async () => {
  let finish!: (value: string) => void;
  let capturing = false;
  const native = transport(
    vi.fn(async (command: string) => {
      if (command !== 'browser_screenshot') return undefined;
      capturing = true;
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    }),
  );
  const session = native.host.create({
    id: 'navigating-guest',
    initialUrl: committed.url,
  });
  await session.readiness;
  native.send({ type: 'state', state: committed });
  await session.updateView({ x: 0, y: 0, width: 800, height: 600 }, true);
  const work = session.screenshot!();
  const rejected = expect(work).rejects.toThrow('page-changed');
  await vi.waitFor(() => expect(capturing).toBe(true));
  native.send({
    type: 'state',
    state: { ...committed, documentId: 2, url: 'http://localhost:5173/next' },
  });
  finish('data:image/png;base64,iVBORw0KGgo=');
  await rejected;
});

it('captures the exact hidden guest before it has ever been shown', async () => {
  const native = transport(
    vi.fn(async (command: string) =>
      command === 'browser_screenshot'
        ? 'data:image/png;base64,iVBORw0KGgo='
        : undefined,
    ),
  );
  const session = native.host.create({
    id: 'hidden-live-guest',
    initialUrl: committed.url,
  });
  await session.readiness;
  native.send({ type: 'state', state: committed });
  const options = { target: { selector: 'main' } };
  await expect(
    session.screenshot!(options, AbortSignal.timeout(1_000)),
  ).resolves.toEqual({ mediaType: 'image/png', base64: 'iVBORw0KGgo=' });
  expect(native.invoke.mock.calls.map(([command]) => command)).toEqual([
    'browser_create',
    'browser_screenshot',
  ]);
  expect(native.invoke).toHaveBeenLastCalledWith('browser_screenshot', {
    id: 'hidden-live-guest',
    captureId: expect.any(String),
    options,
  });
});

it('propagates the native viewport error without waiting for the tab to be shown', async () => {
  const native = transport(
    vi.fn(async (command: string) => {
      if (command === 'browser_screenshot')
        throw new Error('screenshot-unavailable: the tab has no pane bounds');
    }),
  );
  const session = native.host.create({ id: 'no-pane-viewport' });
  await session.readiness;
  await expect(
    session.screenshot!({ viewport: 'user' }, AbortSignal.timeout(1_000)),
  ).rejects.toThrow('screenshot-unavailable: the tab has no pane bounds');
  expect(native.invoke.mock.calls.map(([command]) => command)).toEqual([
    'browser_create',
    'browser_screenshot',
  ]);
});

it('does not start a capture after its tab closes', async () => {
  const native = transport();
  const session = native.host.create({ id: 'closing-capture' });
  await session.readiness;
  const work = session.screenshot!();
  const rejected = expect(work).rejects.toThrow('closed');
  await session.close();
  await rejected;
  expect(
    native.invoke.mock.calls.some(([name]) => name === 'browser_screenshot'),
  ).toBe(false);
});

it('sends screenshot options to native and cancels the same capture on abort', async () => {
  let finish!: (value: string) => void;
  const native = transport(
    vi.fn(async (command: string) => {
      if (command === 'browser_screenshot')
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      if (command === 'browser_cancel_screenshot')
        finish('data:image/png;base64,iVBORw0KGgo=');
      return undefined;
    }),
  );
  const session = native.host.create({ id: 'capture-options' });
  await session.readiness;
  await session.updateView({ x: 0, y: 0, width: 800, height: 600 }, true);
  const abort = new AbortController();
  const options = {
    viewport: { width: 390, height: 844 },
    target: { selector: 'main' },
  };
  const work = session.screenshot!(options, abort.signal);
  const rejected = expect(work).rejects.toThrow('cancelled');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  const capture = native.invoke.mock.calls.find(
    ([name]) => name === 'browser_screenshot',
  )![1];
  expect(capture).toMatchObject({ id: 'capture-options', options });
  abort.abort();
  await rejected;
  expect(native.invoke).toHaveBeenCalledWith('browser_cancel_screenshot', {
    id: 'capture-options',
    captureId: capture!.captureId,
  });
});

it('screenshots a URL in a disposable hidden viewport without creating a browser tab', async () => {
  const native = captureTransport();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'capture_session_open') return 'hidden';
    if (command === 'capture_session_snapshot')
      return 'data:image/png;base64,aGVsbG8=';
    return undefined;
  });
  await expect(
    native.host.captureScreenshot!({
      url: 'http://127.0.0.1:5219/',
      viewport: { width: 390, height: 844, pixelRatio: 1 },
    }),
  ).resolves.toEqual({
    ok: true,
    image: { mediaType: 'image/png', base64: 'aGVsbG8=' },
  });
  expect(native.invoke.mock.calls.map(([name]) => name)).toEqual([
    'capture_session_open',
    'capture_session_snapshot',
    'capture_session_close',
  ]);
  expect(native.invoke).toHaveBeenCalledWith('capture_session_open', {
    url: 'http://127.0.0.1:5219/',
    width: 390,
    height: 844,
    pixelRatio: 1,
  });
  expect(native.invoke).toHaveBeenCalledWith('capture_session_snapshot', {
    sessionId: 'hidden',
    rect: { x: 0, y: 0, width: 390, height: 844 },
  });
  expect(native.closed()).toEqual(['hidden']);
});

it('takes a diagnostic top screenshot in the hidden session before closing it', async () => {
  const native = captureTransport();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'capture_session_open') return 'hidden';
    if (command === 'capture_session_snapshot')
      return 'data:image/png;base64,aGVsbG8=';
    return undefined;
  });
  vi.mocked(capturePage).mockResolvedValueOnce({
    layerTree: {},
    warnings: [],
    metrics: {},
  } as never);
  const result = await native.host.capturePage!({
    ...REQUEST,
    viewport: { width: 1440, height: 900, pixelRatio: 1 },
    screenshot: { maxHeightPx: 4096 },
  });
  expect(result).toMatchObject({
    ok: true,
    screenshot: { mediaType: 'image/png', base64: 'aGVsbG8=' },
  });
  expect(native.invoke).toHaveBeenCalledWith('capture_session_snapshot', {
    sessionId: 'hidden',
    rect: { x: 0, y: 0, width: 1440, height: 900 },
  });
  expect(
    native.invoke.mock.calls
      .map(([name]) => name)
      .indexOf('capture_session_snapshot'),
  ).toBeLessThan(
    native.invoke.mock.calls
      .map(([name]) => name)
      .indexOf('capture_session_close'),
  );
  expect(native.closed()).toEqual(['hidden']);
});
it('fails explicitly and closes when a requested hidden snapshot is unavailable', async () => {
  const native = captureTransport();
  vi.mocked(capturePage).mockResolvedValueOnce({
    layerTree: {},
    warnings: [],
    metrics: {},
  } as never);
  await expect(
    native.host.capturePage!({ ...REQUEST, screenshot: { maxHeightPx: 4096 } }),
  ).resolves.toMatchObject({ ok: false, error: 'capture-failed' });
  expect(native.closed()).toEqual(['s1']);
});
it('closes its hidden capture on cancellation while native snapshot is pending', async () => {
  const native = captureTransport();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'capture_session_open') return 'hidden';
    if (command === 'capture_session_snapshot') return new Promise(() => {});
    return undefined;
  });
  vi.mocked(capturePage).mockResolvedValueOnce({
    layerTree: {},
    warnings: [],
    metrics: {},
  } as never);
  const controller = new AbortController();
  const pending = native.host.capturePage!({
    ...REQUEST,
    screenshot: { maxHeightPx: 4096 },
    signal: controller.signal,
  });
  await vi.waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith(
      'capture_session_snapshot',
      expect.anything(),
    ),
  );
  controller.abort();
  await expect(pending).resolves.toMatchObject({
    ok: false,
    error: 'cancelled',
  });
  expect(native.closed()).toEqual(['hidden']);
});
