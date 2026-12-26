import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
} from '@repo/web-capture';
import { createNativeBrowserHost } from '../../src/host/browserHost';
import { CaptureTooLargeError } from '@repo/web-capture/hosts/webview';

vi.mock('@repo/web-capture', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/web-capture')>()),
  capturePage: vi.fn(),
}));

function transport(
  invoke = vi.fn(
    async (_command: string, _args?: Record<string, unknown>) => undefined,
  ),
) {
  return { host: createNativeBrowserHost(invoke), invoke };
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

// Seam: the native browser host plus its platform IPC boundary. No UI tests.
describe('native system browser', () => {
  it('opens only HTTP(S) addresses through the system browser', async () => {
    const open = vi.fn(async (_url: string) => {});
    const host = createNativeBrowserHost(async () => {}, open);
    await host.openExternal('http://localhost:5173');
    expect(open).toHaveBeenCalledWith('http://localhost:5173/');
    await expect(host.openExternal('file:///tmp/private')).rejects.toThrow(
      'HTTP',
    );
    expect(open).toHaveBeenCalledOnce();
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
  const host = createNativeBrowserHost(invoke, undefined, {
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
        rootSelector: 'main > button',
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
      root: { selector: 'main > button' },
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

  it.each([
    ['navigation-failed:network', /could not be reached/],
    ['navigation-failed:404', /HTTP 404/],
    ['navigation-failed:unsupported', /not a web page/],
  ])(
    'says why a page could not load (%s) instead of a bare failed capture',
    async (cause, message) => {
      const native = captureTransport(() => Promise.reject(cause));
      const result = await native.host.capturePage!(REQUEST);
      expect(result).toMatchObject({ ok: false, error: 'capture-failed' });
      expect(result.ok ? '' : result.message).toMatch(message);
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
    await vi.waitFor(() => expect(native.closed()).toEqual(['s1']));
  });

  it('answers cancellation while navigation is pending and retains the slot until cleanup', async () => {
    const opening = deferred();
    let nextSession = 0;
    const native = captureTransport(() =>
      opening.promise.then(() => `s${++nextSession}`),
    );
    const controller = new AbortController();
    const capture = native.host.capturePage!({
      ...REQUEST,
      signal: controller.signal,
    });
    const finished = vi.fn();
    void capture.then(finished);
    controller.abort();
    try {
      await vi.waitFor(
        () =>
          expect(finished).toHaveBeenCalledWith(
            expect.objectContaining({ ok: false, error: 'cancelled' }),
          ),
        { timeout: 100 },
      );
      expect(native.closed()).toEqual([]);

      const another = new AbortController();
      const screenshot = native.host.captureScreenshot!({
        ...REQUEST,
        signal: another.signal,
      });
      await expect(native.host.capturePage!(REQUEST)).resolves.toMatchObject({
        ok: false,
        error: 'busy',
      });
      another.abort();
      await expect(screenshot).resolves.toMatchObject({
        ok: false,
        error: 'cancelled',
      });
    } finally {
      opening.resolve();
    }
    await vi.waitFor(() => expect(native.closed()).toEqual(['s1', 's2']));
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

describe('native frame session (code link)', () => {
  it('is not offered by a shell without the guest browser, so nothing offers to run a project', () => {
    const host = createNativeBrowserHost(async () => {}, undefined, {
      enableCapture: false,
    });
    expect(host.openFrameSession).toBeUndefined();
    expect(host.capturePage).toBeUndefined();
  });

  it('loads the page with the page script, answers closures as JSON and frees its slot on close', async () => {
    const native = captureTransport();
    native.invoke.mockImplementation(async (command) => {
      if (command === 'capture_session_open') return 's1';
      if (command === 'capture_session_evaluate')
        return JSON.stringify({ nodes: 3 });
      return undefined;
    });
    const opened = await native.host.openFrameSession!({
      ...REQUEST,
      url: 'http://localhost:5173',
      pageScript: 'globalThis.__crystalLit = {};',
    });
    if (!opened.ok) throw new Error(opened.error);
    await expect(
      opened.session.evaluate('(arg) => arg', { a: 1 }, 1000),
    ).resolves.toEqual({ nodes: 3 });
    await opened.session.close();
    expect(native.invoke.mock.calls).toEqual([
      [
        'capture_session_open',
        {
          url: 'http://localhost:5173/',
          ...REQUEST.viewport,
          pageScript: expect.stringContaining('globalThis.__crystalLit = {};'),
        },
      ],
      [
        'capture_session_evaluate',
        {
          sessionId: 's1',
          source: '(arg) => arg',
          argJson: '{"a":1}',
          timeoutMs: 1000,
        },
      ],
      ['capture_session_close', { sessionId: 's1' }],
    ]);
  });

  it.each([
    ['localhost', true],
    ['127.0.0.1', true],
    ['127.8.0.3', true],
    ['[::1]', true],
    ['example.com', false],
    ['localhost.example.com', false],
    ['127.0.0.1.example.com', false],
    ['app.localhost', false],
    ['192.168.0.10', false],
    ['[::2]', false],
    ['', false],
  ])(
    'hands the page script to a document on %s only when it is this machine (%s)',
    async (hostname, runs) => {
      const native = captureTransport();
      await native.host.openFrameSession!({
        ...REQUEST,
        url: 'http://localhost:5173',
        pageScript: 'page.lit = {}; // the last line may be a comment',
      });
      const { pageScript } = native.invoke.mock.calls.find(
        ([command]) => command === 'capture_session_open',
      )![1] as { pageScript: string };
      const page: { lit?: unknown } = {};
      new Function('location', 'page', pageScript)({ hostname }, page);
      expect('lit' in page).toBe(runs);
    },
  );

  it('shares the capture-session budget: a third session is busy until one closes', async () => {
    const native = captureTransport();
    const a = await native.host.openFrameSession!(REQUEST);
    const b = await native.host.openFrameSession!(REQUEST);
    expect(a.ok && b.ok).toBe(true);
    await expect(native.host.openFrameSession!(REQUEST)).resolves.toMatchObject(
      { ok: false, error: 'busy' },
    );
    if (a.ok) await a.session.close();
    await expect(native.host.openFrameSession!(REQUEST)).resolves.toMatchObject(
      { ok: true },
    );
  });
});
