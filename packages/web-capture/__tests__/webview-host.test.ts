// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebViewHost } from '../src/bridge/webviewHost';
import type { HostRequest } from '../src/bridge/protocol';
import type { DomLayer } from '../src/dom-snapshot';
import type { VisualRegionRequest } from '../src/capture-host';

const viewport = (values: Record<'scrollX' | 'scrollY' | 'innerWidth' | 'innerHeight', number>) => {
  for (const [key, value] of Object.entries(values))
    Object.defineProperty(window, key, { value, configurable: true });
};

const region = (rect: DomLayer['rect']): VisualRegionRequest => ({
  stateKey: 'state',
  index: 0,
  layer: { rect } as DomLayer,
  // The in-page host (removed with the in-page capture) still adds its own origin to layer.rect.
  documentRect: rect,
  backgroundOnly: false,
  extent: { width: 1000, height: 1000 },
  timeoutMs: 1000,
});

afterEach(() => viewport({ scrollX: 0, scrollY: 0, innerWidth: 1024, innerHeight: 768 }));

describe('WebView capture host visual regions', () => {
  it('adds the capture origin back and subtracts the scroll to reach viewport pixels', async () => {
    viewport({ scrollX: 0, scrollY: 50, innerWidth: 800, innerHeight: 600 });
    const request = vi.fn(async (_: HostRequest) => 'data:image/png;base64,AA==');
    const host = createWebViewHost(request, { x: 100, y: 200 });
    await expect(
      host.captureVisualRegion(region({ x: 10, y: 20, width: 30, height: 40 })),
    ).resolves.toBe('data:image/png;base64,AA==');
    expect(request).toHaveBeenCalledWith({
      type: 'snapshot',
      rect: { x: 110, y: 170, width: 30, height: 40 },
    });
  });

  it('answers null without asking native for a region outside the viewport', async () => {
    viewport({ scrollX: 0, scrollY: 50, innerWidth: 800, innerHeight: 600 });
    const request = vi.fn(async (_: HostRequest) => 'data:image/png;base64,AA==');
    const host = createWebViewHost(request, { x: 100, y: 200 });
    await expect(
      host.captureVisualRegion(region({ x: 10, y: 2000, width: 30, height: 40 })),
    ).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
