import { describe, expect, it, vi } from 'vitest';
import {
  CaptureTimeoutError,
  type DomLayer,
  type VisualRegionRequest,
} from '@repo/web-capture';
import {
  CaptureTooLargeError,
  createWebViewCaptureHost,
} from '../../src/host/webViewCaptureHost';

type Invoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

function fakeInvoke(answer: (command: string, args: Record<string, unknown>) => unknown) {
  return vi.fn<Invoke>(async (command, args = {}) => answer(command, args));
}

const noFonts = vi.fn(async () => null);

function region(
  rect: DomLayer['rect'],
  backgroundOnly = false,
): VisualRegionRequest {
  return {
    stateKey: '__s',
    index: 3,
    layer: { rect } as DomLayer,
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
  it('serializes a closure with the __name shim and parses its JSON result', async () => {
    const invoke = fakeInvoke((_command, args) =>
      JSON.stringify(runAsNative(args)),
    );
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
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

  it('reads loaded assets with the lower-case native kind and never rejects', async () => {
    const invoke = vi.fn<Invoke>();
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    invoke.mockResolvedValueOnce('data:image/png;base64,AA==');
    await expect(
      host.readLoadedAsset('https://a.test/x.png', 'Image'),
    ).resolves.toBe('data:image/png;base64,AA==');
    expect(invoke).toHaveBeenLastCalledWith('capture_session_fetch', {
      sessionId: 's1',
      url: 'https://a.test/x.png',
      kind: 'image',
    });
    invoke.mockResolvedValueOnce('');
    await expect(
      host.readLoadedAsset('https://a.test/f.woff2', 'Font'),
    ).resolves.toBeNull();
    expect(invoke.mock.calls[1]![1]).toMatchObject({ kind: 'font' });
    invoke.mockRejectedValueOnce('capture-session-closed');
    await expect(
      host.readLoadedAsset('https://a.test/s.css', 'Stylesheet'),
    ).resolves.toBeNull();
    expect(invoke.mock.calls[2]![1]).toMatchObject({ kind: 'stylesheet' });
  });

  it('fetches the stylesheets the page cannot read and decodes their text', async () => {
    const css = '@font-face{font-family:X;src:url(x.woff2)}';
    const invoke = fakeInvoke((command, args) => {
      if (command === 'capture_session_evaluate')
        return JSON.stringify([
          'https://cdn.test/a.css',
          'https://cdn.test/missing.css',
        ]);
      return args.url === 'https://cdn.test/a.css'
        ? `data:text/css;base64,${Buffer.from(css).toString('base64')}`
        : '';
    });
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    await expect(host.readStyleSheets()).resolves.toEqual([
      { url: 'https://cdn.test/a.css', text: css },
    ]);
    expect(invoke).toHaveBeenCalledWith('capture_session_fetch', {
      sessionId: 's1',
      url: 'https://cdn.test/a.css',
      kind: 'stylesheet',
    });
  });

  it('snapshots a layer at its document position, offset by the capture root', async () => {
    const invoke = fakeInvoke((command) =>
      command === 'capture_session_evaluate'
        ? JSON.stringify({ x: 40, y: 1200 })
        : 'data:image/png;base64,QQ==',
    );
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    host.newStateKey();
    await expect(
      host.captureVisualRegion(region({ x: 10, y: 20, width: 30, height: 40 })),
    ).resolves.toBe('data:image/png;base64,QQ==');
    expect(invoke).toHaveBeenLastCalledWith('capture_session_snapshot', {
      sessionId: 's1',
      rect: { x: 50, y: 1220, width: 30, height: 40 },
    });
  });

  it('answers null for an unavailable snapshot and for background-only regions', async () => {
    const invoke = fakeInvoke((command) =>
      command === 'capture_session_evaluate' ? '{"x":0,"y":0}' : '',
    );
    const host = createWebViewCaptureHost(invoke, 's1', noFonts);
    await expect(
      host.captureVisualRegion(region({ x: 0, y: 0, width: 5, height: 5 })),
    ).resolves.toBeNull();
    invoke.mockClear();
    // The session cannot hide a region's foreground, so its pixels would double the text.
    await expect(
      host.captureVisualRegion(
        region({ x: 0, y: 0, width: 5, height: 5 }, true),
      ),
    ).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('issues distinct state keys and delegates font normalization', async () => {
    const normalize = vi.fn(async () => ({
      bytes: new Uint8Array([1]),
      format: 'ttf' as const,
      family: 'Inter',
    }));
    const host = createWebViewCaptureHost(vi.fn<Invoke>(), 's1', normalize);
    expect(host.newStateKey()).not.toBe(host.newStateKey());
    const request = { family: 'Inter', variations: {}, maxBytes: 10 };
    await host.normalizeFont(new Uint8Array([9]), request);
    expect(normalize).toHaveBeenCalledWith(new Uint8Array([9]), request);
  });
});
