import { describe, expect, it, vi } from 'vitest';
import {
  CaptureTimeoutError,
  DEFAULT_CAPTURE_LIMITS,
  type DomLayer,
  type VisualRegionRequest,
} from '../../src';
import {
  CaptureTooLargeError,
  createWebViewCaptureHost,
} from '../../src/hosts/webview';

type Invoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

function fakeInvoke(
  answer: (command: string, args: Record<string, unknown>) => unknown,
) {
  return vi.fn<Invoke>(async (command, args = {}) => answer(command, args));
}

const noFonts = vi.fn(async () => null);

/** A PNG signature and IHDR chunk declaring `width × height`, and nothing else. */
function pngHeader(width: number, height: number): string {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

/** A region whose layer sits at `rect` relative to a capture root at `origin`. */
function region(
  rect: DomLayer['rect'],
  origin = { x: 0, y: 0 },
  backgroundOnly = false,
): VisualRegionRequest {
  return {
    stateKey: '__s',
    index: 3,
    layer: { rect } as DomLayer,
    documentRect: { ...rect, x: rect.x + origin.x, y: rect.y + origin.y },
    backgroundOnly,
    extent: { width: 800, height: 600 },
    timeoutMs: 1000,
  };
}

/** Runs a source string the way native does: `(source)(JSON.parse(argJson))`. */
function runAsNative(args: Record<string, unknown>): unknown {
  const fn = new Function(`return (${args.source as string});`)() as (
    arg: unknown,
  ) => unknown;
  return fn(JSON.parse(args.argJson as string));
}

describe('WebViewCaptureHost', () => {
  it('routes evaluation to the webview and font normalization to the local normalizer', async () => {
    const invoke = fakeInvoke((_command, args) =>
      JSON.stringify(runAsNative(args)),
    );
    const font = {
      bytes: new Uint8Array([1]),
      format: 'ttf' as const,
      family: 'Inter',
    };
    const normalize = vi.fn(async () => font);
    const host = createWebViewCaptureHost(invoke, 's1', normalize);
    // A nested named function is what esbuild's keepNames wraps in __name(...).
    const result = await host.evaluate(
      ({ a, b }: { a: number; b: number }) => {
        function sum(x: number, y: number) {
          return x + y;
        }
        return { total: sum(a, b) };
      },
      { a: 2, b: 3 },
    );
    expect(result).toEqual({ total: 5 });
    const [command, args] = invoke.mock.calls[0]!;
    expect(command).toBe('capture_session_evaluate');
    expect(args).toMatchObject({ sessionId: 's1', argJson: '{"a":2,"b":3}' });
    expect(args!.source).toContain('__name');
    expect(args!.timeoutMs).toEqual(expect.any(Number));

    const input = new Uint8Array([9]);
    const request = { family: 'Inter', variations: {}, maxBytes: 10 };
    await expect(host.normalizeFont(input, request)).resolves.toEqual(font);
    expect(normalize).toHaveBeenCalledExactlyOnceWith(input, request);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('passes an undefined argument as JSON null and an undefined result back as null', async () => {
    const invoke = fakeInvoke(() => 'null');
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    await expect(host.evaluate(() => undefined, undefined)).resolves.toBeNull();
    expect(invoke.mock.calls[0]![1]).toMatchObject({ argJson: 'null' });
  });

  it('maps native evaluate failures to capture errors', async () => {
    const invoke = vi.fn<Invoke>();
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    invoke.mockRejectedValueOnce('evaluate-timeout');
    await expect(host.evaluate(() => 1, null)).rejects.toBeInstanceOf(
      CaptureTimeoutError,
    );
    invoke.mockRejectedValueOnce('capture-too-large');
    await expect(host.evaluate(() => 1, null)).rejects.toBeInstanceOf(
      CaptureTooLargeError,
    );
    invoke.mockRejectedValueOnce('evaluate-failed:boom');
    await expect(host.evaluate(() => 1, null)).rejects.toThrow(
      'evaluate-failed:boom',
    );
  });

  it('reads a loaded asset in the page first and makes no native fetch when it has it', async () => {
    const invoke = fakeInvoke((command, args) => {
      if (command !== 'capture_session_evaluate') throw new Error(command);
      expect(args.source).toContain('readAsDataURL');
      expect(JSON.parse(args.argJson as string)).toEqual({
        url: 'https://a.test/x.png',
        cap: DEFAULT_CAPTURE_LIMITS.maxImageBytes,
        timeout: 5_000,
      });
      return JSON.stringify('data:image/png;base64,AA==');
    });
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    await expect(
      host.readLoadedAsset('https://a.test/x.png', 'Image'),
    ).resolves.toBe('data:image/png;base64,AA==');
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('falls back to the native fetch, with the lower-case kind, when the page has nothing usable', async () => {
    // The page answers null (no CORS), the wrong kind of body, or fails outright; native
    // answers an asset, nothing, or a closed session, and the port never rejects.
    const page: (() => unknown)[] = [
      () => 'null',
      () => JSON.stringify('data:text/html;base64,AA=='),
      () => {
        throw 'evaluate-failed:boom';
      },
    ];
    const native: (() => unknown)[] = [
      () => 'data:image/png;base64,AA==',
      () => '',
      () => {
        throw 'capture-session-closed';
      },
    ];
    const invoke = vi.fn<Invoke>(async (command) =>
      (command === 'capture_session_evaluate' ? page : native).shift()!(),
    );
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    await expect(
      host.readLoadedAsset('https://a.test/x.png', 'Image'),
    ).resolves.toBe('data:image/png;base64,AA==');
    await expect(
      host.readLoadedAsset('https://a.test/f.woff2', 'Font'),
    ).resolves.toBeNull();
    await expect(
      host.readLoadedAsset('https://a.test/s.css', 'Stylesheet'),
    ).resolves.toBeNull();
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === 'capture_session_fetch',
      ),
    ).toEqual([
      [
        'capture_session_fetch',
        { sessionId: 's1', url: 'https://a.test/x.png', kind: 'image' },
      ],
      [
        'capture_session_fetch',
        { sessionId: 's1', url: 'https://a.test/f.woff2', kind: 'font' },
      ],
      [
        'capture_session_fetch',
        { sessionId: 's1', url: 'https://a.test/s.css', kind: 'stylesheet' },
      ],
    ]);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      'capture_session_evaluate',
      'capture_session_fetch',
      'capture_session_evaluate',
      'capture_session_fetch',
      'capture_session_evaluate',
      'capture_session_fetch',
    ]);
  });

  it('bounds the page read with the capture limits it was given', async () => {
    const invoke = fakeInvoke(() => 'null');
    const limits = {
      ...DEFAULT_CAPTURE_LIMITS,
      maxSingleResourceBytes: 7,
      maxImageBytes: 11,
      maxEvaluateMs: 40,
    };
    const host = createWebViewCaptureHost(invoke, 's1', noFonts, { limits });
    await host.readLoadedAsset('https://a.test/x.png', 'Image');
    expect(
      JSON.parse(invoke.mock.calls[0]![1]!.argJson as string),
    ).toMatchObject({
      cap: 11,
      timeout: 20,
    });
    await host.readLoadedAsset('https://a.test/x.woff2', 'Font');
    expect(
      JSON.parse(invoke.mock.calls[2]![1]!.argJson as string),
    ).toMatchObject({
      cap: 7,
    });
  });

  it('lists unreadable sheets at any @import depth and fetches each, following their own imports', async () => {
    // The page's CSSOM: a readable sheet importing a cross-origin child (rules unreadable).
    class FakeImportRule {
      constructor(readonly styleSheet: unknown) {}
    }
    const protectedSheet = (href: string) => ({
      href,
      get cssRules(): never {
        throw new DOMException('cross-origin', 'SecurityError');
      },
    });
    const child = protectedSheet('https://fonts.test/child.css');
    const readable = {
      href: 'https://site.test/main.css',
      cssRules: [new FakeImportRule(child), {}],
    };
    vi.stubGlobal('CSSImportRule', FakeImportRule);
    vi.stubGlobal('document', {
      styleSheets: [readable, protectedSheet('https://cdn.test/top.css')],
    });
    const bodies: Record<string, string> = {
      'https://fonts.test/child.css':
        '@import url("nested.css");@import"no-space.css";@import/**/url("comment.css") layer(theme) screen; @font-face{font-family:A}',
      'https://fonts.test/nested.css': '@font-face{font-family:B}',
      'https://fonts.test/no-space.css': '@font-face{font-family:D}',
      'https://fonts.test/comment.css': '@font-face{font-family:E}',
      'https://cdn.test/top.css': '@font-face{font-family:C}',
    };
    const invoke = fakeInvoke((command, args) => {
      // The page's own read of a protected sheet fails (no CORS); native fetches it.
      if (command === 'capture_session_evaluate')
        return (args.source as string).includes('readAsDataURL')
          ? 'null'
          : JSON.stringify(runAsNative(args));
      const body = bodies[args.url as string];
      return body
        ? `data:text/css;base64,${Buffer.from(body).toString('base64')}`
        : '';
    });
    try {
      const host = createWebViewCaptureHost(invoke, 's1', noFonts);
      await expect(host.readStyleSheets()).resolves.toEqual([
        {
          url: 'https://fonts.test/child.css',
          text: bodies['https://fonts.test/child.css'],
        },
        {
          url: 'https://cdn.test/top.css',
          text: bodies['https://cdn.test/top.css'],
        },
        {
          url: 'https://fonts.test/nested.css',
          text: bodies['https://fonts.test/nested.css'],
        },
        {
          url: 'https://fonts.test/no-space.css',
          text: bodies['https://fonts.test/no-space.css'],
        },
        {
          url: 'https://fonts.test/comment.css',
          text: bodies['https://fonts.test/comment.css'],
        },
      ]);
      expect(invoke).toHaveBeenCalledWith('capture_session_fetch', {
        sessionId: 's1',
        url: 'https://fonts.test/child.css',
        kind: 'stylesheet',
      });
      expect(invoke).not.toHaveBeenCalledWith(
        'capture_session_fetch',
        expect.objectContaining({ url: 'https://site.test/main.css' }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('skips a malformed or over-budget sheet and keeps the rest', async () => {
    const urls = [
      'https://a.test/bad.css',
      'https://a.test/huge.css',
      'https://a.test/ok.css',
    ];
    const invoke = fakeInvoke((command, args) => {
      if (command === 'capture_session_evaluate') return JSON.stringify(urls);
      if (args.url === urls[0]) return 'data:text/css;base64,%%%not-base64';
      if (args.url === urls[1])
        return `data:text/css,${'a'.repeat(25_000_001)}`;
      return 'data:text/css,b{}';
    });
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    await expect(host.readStyleSheets()).resolves.toEqual([
      { url: 'https://a.test/ok.css', text: 'b{}' },
    ]);
  });

  /**
   * A session whose viewport is `viewport`, whose page is scrolled to `page`, and whose snapshots
   * answer `snapshot(rect)`. The host's own scroll closures run for real against `page`, with
   * the page's `scrollTo` injected as a spy; `shifts(arg)` answers each `shiftVisualRegion`.
   */
  function regionSession(
    viewport: { width: number; height: number },
    snapshot: (rect: Record<string, number>) => string = () =>
      'data:image/png;base64,QQ==',
    onEvaluate: (source: string, arg: unknown) => void = () => {},
    page = { x: 0, y: 0 },
    shifts: (arg: { dx: number; dy: number }) => boolean = () => true,
  ) {
    const evaluated: string[] = [];
    const scrollTo = vi.fn(
      (options: { left: number; top: number; behavior: string }) => {
        page.x = options.left;
        page.y = options.top;
      },
    );
    const invoke = fakeInvoke((command, args) => {
      if (command === 'capture_session_snapshot')
        return snapshot(args.rect as Record<string, number>);
      const source = args.source as string;
      const arg = JSON.parse(args.argJson as string) as unknown;
      onEvaluate(source, arg);
      const named = (name: string) => source.includes(`function ${name}(`);
      const runScroll = () => {
        // Browser scroll coordinates are live getters: one atomic task may scroll, restore
        // styles, then check the coordinates again without issuing another scroll.
        const fn = new Function(
          'window',
          `with (window) { return (${source}); }`,
        )({
          get scrollX() {
            return page.x;
          },
          get scrollY() {
            return page.y;
          },
          scrollTo,
        }) as (arg: unknown) => unknown;
        return JSON.stringify(fn(arg) ?? null);
      };
      // A grab opens with ONE call that reads the viewport, then isolates the region.
      if (source.includes('clientWidth')) {
        evaluated.push('viewport');
        if (named('isolateVisualRegion'))
          evaluated.push(`isolate ${JSON.stringify(arg)}`);
        return JSON.stringify({
          ...viewport,
          scrollX: page.x,
          scrollY: page.y,
        });
      }
      // …and closes with ONE call that hands off the viewport, restores styles and scroll.
      if (named('restoreVisualRegion') && named('scrollCaptureViewport')) {
        const { savedKey, scroll, nextViewport } = arg as {
          savedKey: string;
          scroll: { x: number; y: number } | null;
          nextViewport?: { x: number; y: number };
        };
        if (nextViewport)
          evaluated.push(`next viewport ${JSON.stringify(nextViewport)}`);
        evaluated.push(`restore ${JSON.stringify({ savedKey })}`);
        const target = nextViewport ?? scroll;
        if (target) evaluated.push(`restore scroll ${JSON.stringify(target)}`);
        return runScroll();
      }
      if (named('restoreScroll') || named('scrollPageTo')) {
        evaluated.push(
          `${named('restoreScroll') ? 'restore scroll' : 'scroll to'} ${JSON.stringify(arg)}`,
        );
        return runScroll();
      }
      if (named('isolateVisualRegion')) {
        evaluated.push(`isolate ${JSON.stringify(arg)}`);
        return 'null';
      }
      if (named('shiftVisualRegion')) {
        const shift = arg as { dx: number; dy: number };
        evaluated.push(`shift ${shift.dx},${shift.dy}`);
        return JSON.stringify(shifts(shift));
      }
      if (named('restoreVisualRegion')) {
        evaluated.push(`restore ${JSON.stringify(arg)}`);
        return 'null';
      }
      throw new Error(`unexpected closure ${source.slice(0, 60)}`);
    });
    const composed: unknown[] = [];
    const raster = {
      size: vi.fn(async () => ({ width: 200, height: 100 })),
      compose: vi.fn(async (width: number, height: number, tiles: unknown) => {
        composed.push({ width, height, tiles });
        return 'data:image/png;base64,Q09NUA==';
      }),
    };
    const host = createWebViewCaptureHost(invoke, 's1', noFonts, { raster });
    const snapshots = () =>
      invoke.mock.calls
        .filter(([command]) => command === 'capture_session_snapshot')
        .map(([, args]) => args!.rect);
    return {
      host,
      invoke,
      evaluated,
      composed,
      raster,
      snapshots,
      page,
      scrollTo,
    };
  }

  it('owns one original viewport per session despite isolated classic-scrollbar width changes', async () => {
    const viewport = { width: 800, height: 600 };
    const opens: { capturedViewport?: unknown }[] = [];
    const native = regionSession(
      viewport,
      undefined,
      (source, arg) => {
        if (source.includes('clientWidth'))
          opens.push(arg as { capturedViewport?: unknown });
      },
      { x: 0, y: 1000 },
    );
    expect(native.host.newStateKey()).not.toBe(native.host.newStateKey());
    const request = region(
      { x: 10, y: 20, width: 30, height: 40 },
      { x: 0, y: 1000 },
    );
    const first = native.host.createVisualRegionSession!();
    await first.capture(request);
    viewport.width = 776; // Isolation exposed a 24px classic scrollbar.
    await first.capture(request);
    expect(opens[0]?.capturedViewport).toBeNull();
    expect(opens[1]?.capturedViewport).toEqual({
      width: 800,
      height: 600,
      scrollX: 0,
      scrollY: 1000,
    });
    await first.dispose();
    await expect(first.capture(request)).rejects.toThrow('disposed');
    const second = native.host.createVisualRegionSession!();
    await second.capture(request);
    expect(opens[2]?.capturedViewport).toBeNull();
    await second.dispose();
  });

  it('restores the original scroll after a session snapshot changed it', async () => {
    const page = { x: 0, y: 1000 };
    const native = regionSession(
      { width: 800, height: 600 },
      () => {
        page.y = 1100;
        return 'data:image/png;base64,QQ==';
      },
      undefined,
      page,
    );
    const session = native.host.createVisualRegionSession!();
    await session.capture(
      region({ x: 0, y: 0, width: 20, height: 20 }, { x: 0, y: 1000 }),
    );
    expect(page).toEqual({ x: 0, y: 1000 });
    await session.dispose();
  });

  it('keeps an explicit disposal handoff in one native task without redundant scrolling', async () => {
    const native = regionSession(
      { width: 800, height: 600 },
      undefined,
      undefined,
      { x: 0, y: 300 },
    );
    const session = native.host.createVisualRegionSession!();
    await session.capture(
      region({ x: 0, y: 0, width: 20, height: 20 }, { x: 0, y: 300 }),
    );
    const callsBeforeDispose = native.invoke.mock.calls.length;
    await session.dispose({ nextViewport: { x: 0, y: 900 } });
    expect(native.page).toEqual({ x: 0, y: 900 });
    expect(native.scrollTo.mock.calls).toEqual([
      [{ left: 0, top: 900, behavior: 'instant' }],
    ]);
    expect(native.invoke.mock.calls.slice(callsBeforeDispose)).toEqual([
      ['capture_session_evaluate', expect.any(Object)],
    ]);
    await session.dispose({ nextViewport: { x: 0, y: 1200 } });
    expect(native.page).toEqual({ x: 0, y: 900 });
    expect(native.invoke).toHaveBeenCalledTimes(callsBeforeDispose + 1);
  });

  it('does not publish an original viewport or snapshot after disposal during its first evaluation', async () => {
    let finish: (value: unknown) => void = () => {};
    let opened: () => void = () => {};
    const opening = new Promise<void>((resolve) => {
      opened = resolve;
    });
    const invoke = fakeInvoke((command, args) => {
      if (
        command === 'capture_session_evaluate' &&
        String(args.source).includes('clientWidth')
      ) {
        opened();
        return new Promise((resolve) => {
          finish = resolve;
        });
      }
      return 'null';
    });
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    const session = host.createVisualRegionSession!();
    const capture = session.capture(
      region({ x: 0, y: 0, width: 10, height: 10 }),
    );
    await opening;
    await session.dispose();
    finish(JSON.stringify({ width: 800, height: 600, scrollX: 0, scrollY: 0 }));
    await expect(capture).rejects.toThrow('disposed');
    expect(
      invoke.mock.calls.some(
        ([command]) => command === 'capture_session_snapshot',
      ),
    ).toBe(false);
  });

  it('isolates the region by its element, shifts it under the viewport and restores the page', async () => {
    const session = regionSession({ width: 800, height: 600 });
    await expect(
      session.host.captureVisualRegion(
        region({ x: 10, y: 20, width: 30, height: 40 }, { x: 50, y: 1220 }),
      ),
    ).resolves.toBe('data:image/png;base64,QQ==');
    // The region is moved to the viewport's origin and photographed there, unscrolled.
    expect(session.snapshots()).toEqual([
      { x: 0, y: 0, width: 30, height: 40 },
    ]);
    expect(session.evaluated).toEqual([
      'viewport',
      'isolate {"stateKey":"__s","savedKey":"__s_styles","index":3,"backgroundOnly":false}',
      'shift -60,-1240',
      'restore {"savedKey":"__s_styles"}',
      'restore scroll {"x":0,"y":0}',
    ]);
    expect(session.scrollTo).not.toHaveBeenCalled();
    expect(session.raster.compose).not.toHaveBeenCalled();
  });

  it('photographs a region already in view where it is, without shifting it', async () => {
    const session = regionSession(
      { width: 800, height: 600 },
      undefined,
      undefined,
      {
        x: 0,
        y: 1000,
      },
    );
    await session.host.captureVisualRegion(
      region({ x: 10, y: 20, width: 30, height: 40 }, { x: 0, y: 1200 }),
    );
    expect(session.snapshots()).toEqual([
      { x: 10, y: 1220, width: 30, height: 40 },
    ]);
    expect(session.evaluated.some((step) => step.startsWith('shift'))).toBe(
      false,
    );
  });

  it('isolates a background-only region the same way, foreground hidden', async () => {
    const session = regionSession({ width: 800, height: 600 });
    await session.host.captureVisualRegion(
      region({ x: 0, y: 0, width: 5, height: 5 }, undefined, true),
    );
    expect(session.evaluated[1]).toContain('"backgroundOnly":true');
  });

  it('tiles a region larger than the viewport and stitches the tiles at device scale', async () => {
    const session = regionSession({ width: 100, height: 50 });
    await expect(
      session.host.captureVisualRegion(
        region({ x: 0, y: 0, width: 150, height: 120 }, { x: 10, y: 0 }),
      ),
    ).resolves.toBe('data:image/png;base64,Q09NUA==');
    // No tile fits the viewport where it is laid out, so each is shifted to its origin.
    expect(
      session.evaluated.filter((step) => step.startsWith('shift')),
    ).toEqual([
      'shift -10,0',
      'shift -110,0',
      'shift -10,-50',
      'shift -110,-50',
      'shift -10,-100',
      'shift -110,-100',
    ]);
    expect(session.snapshots()).toEqual([
      { x: 0, y: 0, width: 100, height: 50 },
      { x: 0, y: 0, width: 50, height: 50 },
      { x: 0, y: 0, width: 100, height: 50 },
      { x: 0, y: 0, width: 50, height: 50 },
      { x: 0, y: 0, width: 100, height: 20 },
      { x: 0, y: 0, width: 50, height: 20 },
    ]);
    // The first tile decodes 200 px wide for 100 CSS px: two device pixels per CSS px.
    expect(session.composed).toEqual([
      {
        width: 300,
        height: 240,
        tiles: [
          { dataUrl: 'data:image/png;base64,QQ==', x: 0, y: 0 },
          { dataUrl: 'data:image/png;base64,QQ==', x: 200, y: 0 },
          { dataUrl: 'data:image/png;base64,QQ==', x: 0, y: 100 },
          { dataUrl: 'data:image/png;base64,QQ==', x: 200, y: 100 },
          { dataUrl: 'data:image/png;base64,QQ==', x: 0, y: 200 },
          { dataUrl: 'data:image/png;base64,QQ==', x: 200, y: 200 },
        ],
      },
    ]);
  });

  it('puts a shifted region back before grabbing a tile that is in view where it is laid out', async () => {
    const session = regionSession(
      { width: 100, height: 50 },
      undefined,
      undefined,
      {
        x: 0,
        y: 50,
      },
    );
    await session.host.captureVisualRegion(
      region({ x: 0, y: 0, width: 50, height: 100 }),
    );
    expect(session.evaluated.slice(2, 4)).toEqual(['shift 0,50', 'shift 0,0']);
    expect(session.snapshots()).toEqual([
      { x: 0, y: 50, width: 50, height: 50 },
      { x: 0, y: 50, width: 50, height: 50 },
    ]);
  });

  it('scrolls to each tile only when the region cannot be shifted, then puts the scroll back', async () => {
    const page = { x: 0, y: 120 };
    const session = regionSession(
      { width: 100, height: 50 },
      undefined,
      undefined,
      page,
      () => false,
    );
    await session.host.captureVisualRegion(
      region({ x: 0, y: 0, width: 50, height: 100 }, { x: 0, y: 900 }),
    );
    // Refused once, the shift is not asked again; the tiles are scrolled to and grabbed in place.
    expect(session.evaluated.slice(2)).toEqual([
      'shift 0,-780',
      'scroll to {"x":0,"y":900}',
      'scroll to {"x":0,"y":950}',
      'restore {"savedKey":"__s_styles"}',
      'restore scroll {"x":0,"y":120}',
    ]);
    expect(session.snapshots()).toEqual([
      { x: 0, y: 900, width: 50, height: 50 },
      { x: 0, y: 950, width: 50, height: 50 },
    ]);
    // Instantly, whatever the page's own `scroll-behavior`.
    expect(session.scrollTo.mock.calls).toEqual([
      [{ left: 0, top: 900, behavior: 'instant' }],
      [{ left: 0, top: 950, behavior: 'instant' }],
      [{ left: 0, top: 120, behavior: 'instant' }],
    ]);
    expect(page).toEqual({ x: 0, y: 120 });
  });

  it('pads the part of a region before the document origin instead of stretching the rest', async () => {
    const session = regionSession({ width: 800, height: 600 });
    await session.host.captureVisualRegion(
      region({ x: -4, y: 0, width: 104, height: 10 }),
    );
    expect(session.snapshots()).toEqual([
      { x: 0, y: 0, width: 100, height: 10 },
    ]);
    expect(session.composed).toEqual([
      {
        width: 208,
        height: 20,
        tiles: [{ dataUrl: 'data:image/png;base64,QQ==', x: 8, y: 0 }],
      },
    ]);
  });

  it('answers null for a missing tile, a region outside the document or past the pixel budget, and always restores', async () => {
    let shots = 0;
    const missing = regionSession({ width: 100, height: 50 }, () =>
      ++shots === 2 ? '' : 'data:image/png;base64,QQ==',
    );
    await expect(
      missing.host.captureVisualRegion(
        region({ x: 0, y: 0, width: 50, height: 100 }),
      ),
    ).resolves.toBeNull();
    expect(missing.evaluated.slice(-2)).toEqual([
      'restore {"savedKey":"__s_styles"}',
      'restore scroll {"x":0,"y":0}',
    ]);
    expect(missing.raster.compose).not.toHaveBeenCalled();

    const outside = regionSession({ width: 100, height: 50 });
    await expect(
      outside.host.captureVisualRegion(
        region({ x: -40, y: 0, width: 40, height: 10 }),
      ),
    ).resolves.toBeNull();
    expect(outside.invoke).not.toHaveBeenCalled();

    const huge = regionSession({ width: 100, height: 50 });
    await expect(
      huge.host.captureVisualRegion(
        region({ x: 0, y: 0, width: 5_000, height: 5_000 }),
      ),
    ).resolves.toBeNull();
    expect(huge.snapshots()).toEqual([]);
  });

  it('leaves the page scrolled where it found it, even when a snapshot moved it', async () => {
    // A transport whose snapshot scrolls the page. The host owns the contract that a region grab
    // leaves the scroll as it found it, whatever the transport does internally.
    const scrolling =
      (page: { x: number; y: number }, fail = 0) =>
      (rect: Record<string, number>) => {
        page.x = rect.x! + 7;
        page.y = rect.y! + 300;
        return --fail === 0 ? '' : 'data:image/png;base64,QQ==';
      };
    const page = { x: 0, y: 120 };
    const session = regionSession(
      { width: 100, height: 50 },
      scrolling(page),
      undefined,
      page,
    );
    await expect(
      session.host.captureVisualRegion(
        region({ x: 0, y: 0, width: 150, height: 40 }, { x: 10, y: 4500 }),
      ),
    ).resolves.toBe('data:image/png;base64,Q09NUA==');
    expect(session.snapshots().length).toBe(2);
    expect(session.page).toEqual({ x: 0, y: 120 });
    expect(session.scrollTo).toHaveBeenLastCalledWith({
      left: 0,
      top: 120,
      behavior: 'instant',
    });

    // A grab that fails part-way puts the scroll back too.
    const failing = { x: 0, y: 0 };
    const failed = regionSession(
      { width: 100, height: 50 },
      scrolling(failing, 2),
      undefined,
      failing,
    );
    await expect(
      failed.host.captureVisualRegion(
        region({ x: 0, y: 0, width: 50, height: 100 }, { x: 0, y: 900 }),
      ),
    ).resolves.toBeNull();
    expect(failed.snapshots().length).toBe(2);
    expect(failed.page).toEqual({ x: 0, y: 0 });
  });

  it('issues no scroll of its own when the snapshot left the page where it was', async () => {
    const page = { x: 0, y: 300 };
    const session = regionSession(
      { width: 800, height: 600 },
      undefined,
      undefined,
      page,
    );
    await session.host.captureVisualRegion(
      region({ x: 0, y: 0, width: 30, height: 40 }, { x: 0, y: 3000 }),
    );
    // The restore ran, against the page's own scrollTo, and found nothing to put back.
    expect(session.evaluated.at(-1)).toBe('restore scroll {"x":0,"y":300}');
    expect(session.scrollTo).not.toHaveBeenCalled();
    expect(session.page).toEqual({ x: 0, y: 300 });
  });

  it('restores the page even when isolation fails', async () => {
    const session = regionSession(
      { width: 100, height: 50 },
      undefined,
      (source) => {
        if (source.includes('function isolateVisualRegion('))
          throw 'evaluate-failed:Source element is unavailable';
      },
    );
    await expect(
      session.host.captureVisualRegion(
        region({ x: 0, y: 0, width: 5, height: 5 }),
      ),
    ).rejects.toThrow('Source element is unavailable');
    // Whatever isolation touched before it failed is restored. The viewport is read in the same
    // call, so no scroll was read, and the grab moved none, to put back.
    expect(session.evaluated.slice(-1)).toEqual([
      'restore {"savedKey":"__s_styles"}',
    ]);
    expect(session.scrollTo).not.toHaveBeenCalled();
    expect(session.snapshots()).toEqual([]);
  });

  it('refuses, without decoding it, an image whose header declares more pixels than the budget', async () => {
    const decode = vi.fn(async () => ({ width: 3, height: 2, close() {} }));
    vi.stubGlobal('createImageBitmap', decode);
    try {
      const host = createWebViewCaptureHost(vi.fn<Invoke>(), 's1', noFonts);
      // A 33-byte PNG header claiming 100 000 × 100 000 pixels.
      const huge = pngHeader(100_000, 100_000);
      await expect(host.imageSize(huge, 1_000_000)).resolves.toBeNull();
      expect(decode).not.toHaveBeenCalled();
      // Within the budget, or with no size in the header, it is decoded and
      // the decoded size is the answer.
      await expect(host.imageSize(pngHeader(3, 2), 1_000_000)).resolves.toEqual(
        { width: 3, height: 2 },
      );
      await expect(
        host.imageSize('data:image/x-icon;base64,AAABAAEA', 1_000_000),
      ).resolves.toEqual({ width: 3, height: 2 });
      expect(decode).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
