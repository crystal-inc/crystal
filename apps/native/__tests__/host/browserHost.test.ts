import { describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '@repo/product/platform';
import { createNativeBrowserHost } from '../../src/host/browserHost';

const committed: BrowserState = {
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
    expect(snapshot).toEqual(committed);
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
