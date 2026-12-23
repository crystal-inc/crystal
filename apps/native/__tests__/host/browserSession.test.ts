import { describe, expect, it, vi } from 'vitest';
import type {
  BrowserSessionOptions,
  BrowserState,
} from '@repo/product/platform';
import { createNativeBrowserSession } from '../../src/host/browserSession';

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
  let receive: (value: unknown) => void = () => {};
  return {
    create: (options: BrowserSessionOptions) =>
      createNativeBrowserSession(
        invoke,
        (onmessage) => {
          receive = onmessage;
          return { onmessage };
        },
        options,
      ),
    invoke,
    send: (value: unknown) => receive(value),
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
    const session = native.create({ id: 'failed-events' });
    await expect(session.readiness).rejects.toThrow('Guest unavailable');
    native.send({ type: 'state', state: committed });
    expect(session.getSnapshot().error).toBe('Guest unavailable');
    expect(session.getSnapshot().url).toBeNull();
  });
  it('refuses non-finite and negative browser geometry before crossing the native boundary', async () => {
    const native = transport();
    const session = native.create({ id: 'bounds' });
    await session.readiness;
    await session.updateView({ x: 0, y: 50, width: NaN, height: 300 }, true);
    expect(session.getSnapshot().error).toBe('Invalid browser view bounds.');
    await session.updateView({ x: 0, y: 50, width: -1, height: 300 }, true);
    expect(native.invoke.mock.calls.map(([name]) => name)).toEqual([
      'browser_create',
    ]);
  });
  it('hands valid popup addresses and the page’s shortcuts to its owner while rejecting invalid native events', async () => {
    const native = transport();
    const opened = vi.fn();
    const focusAddress = vi.fn();
    const newTab = vi.fn();
    const closeTab = vi.fn();
    const session = native.create({
      id: 'popup',
      onOpenUrl: opened,
      onFocusAddress: focusAddress,
      onNewTab: newTab,
      onCloseTab: closeTab,
    });
    await session.readiness;
    native.send({ type: 'open-url', url: 'https://example.com/child' });
    native.send({ type: 'focus-address' });
    native.send({ type: 'new-tab' });
    native.send({ type: 'close-tab' });
    expect(newTab).toHaveBeenCalledOnce();
    expect(closeTab).toHaveBeenCalledOnce();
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
      const session = native.create({ id: 'validation' });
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
  it('reports native creation failure and does not dispatch controls or close for an absent guest', async () => {
    const creating = deferred();
    const native = transport(vi.fn(async () => creating.promise));
    const session = native.create({ id: 'unavailable' });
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
    const session = native.create({ id: 'retry' });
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
    const session = native.create({ id: 'controls' });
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
    const session = native.create({ id: 'retry-close' });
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
    const session = native.create({ id: 'pending', onOpenUrl: popup });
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
    const session = native.create({
      id: 'guest-one',
    });
    await session.readiness;
    expect(native.invoke).toHaveBeenCalledWith('browser_create', {
      id: 'guest-one',
      initialUrl: null,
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

  it('passes the page’s corners and the holes overlays cut, and refuses ones native cannot draw', async () => {
    const native = transport();
    const session = native.create({ id: 'holes' });
    await session.readiness;
    const rect = {
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      bottomCorners: [12, 0] as const,
    };
    const hole = { x: 10, y: 10, width: 50, height: 20, radius: 6 };
    await session.updateView(rect, true, [{ kind: 'cutout', ...hole }]);
    expect(native.invoke).toHaveBeenLastCalledWith('browser_update_view', {
      id: 'holes',
      rect,
      visible: true,
      occlusions: [{ kind: 'cutout', ...hole }],
    });
    const calls = native.invoke.mock.calls.length;
    await session.updateView({ ...rect, bottomCorners: [-1, 0] }, true);
    await session.updateView(rect, true, [{ ...hole, radius: -1 }]);
    await session.updateView(rect, true, [{ ...hole, color: [0, 0, 0, 2] }]);
    expect(native.invoke.mock.calls).toHaveLength(calls);
  });
});
