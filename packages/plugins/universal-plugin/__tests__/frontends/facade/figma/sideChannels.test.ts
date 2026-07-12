import { describe, it, expect } from 'vitest';
import { figmaSessionFacade, type FigmaSessionLike } from '../../../../src/frontends/facade/figma/figmaFacade';
import { makeSideChannelRuntime } from '../_fakeSideChannelRuntime';
import { stubActionRunner } from '../_fakeUi';

/**
 * R5 layer D — the figma side-channel façade. `figma.notify` / `figma.viewport` /
 * `figma.createImage` / `figma.clientStorage` / `figma.loadFontAsync` map onto the
 * neutral `runtime.*` capabilities. Each capability is REAL (over a fake port), so
 * these assert the whole figma-dialect → capability → port path.
 */
function setup(): { figma: FigmaSessionLike; ports: ReturnType<typeof makeSideChannelRuntime>['ports'] } {
  const { runtime, ports } = makeSideChannelRuntime();
  const figma = figmaSessionFacade(runtime, stubActionRunner());
  return { figma, ports };
}

describe('figma.notify → runtime.notify', () => {
  it('maps message + timeout/error/button (timeout → timeoutMs) and returns a cancel handle', () => {
    const { figma, ports } = setup();
    const action = (): void => {};

    const handle = figma.notify('Saved', { timeout: 2000, error: false, button: { text: 'Undo', action } });

    expect(ports.notify.calls[0]).toEqual({
      message: 'Saved',
      opts: { timeoutMs: 2000, error: false, button: { text: 'Undo', action } },
    });
    handle.cancel();
    expect(ports.notify.cancels).toBe(1);
  });
});

describe('figma.viewport → runtime.viewport', () => {
  it('reads and writes center + zoom, and scrollAndZoomIntoView frames node ids', () => {
    const { figma, ports } = setup();

    expect(figma.viewport.center).toEqual({ x: 10, y: 20 });
    figma.viewport.center = { x: 5, y: 6 };
    figma.viewport.zoom = 3;
    expect(ports.viewport.state).toEqual({ x: 5, y: 6, zoom: 3 });

    figma.viewport.scrollAndZoomIntoView(['n1', 'n2']);
    expect(ports.viewport.focused).toEqual([['n1', 'n2']]);
  });
});

describe('figma.createImage / getImageByHash → runtime.image', () => {
  it('createImage registers bytes (async) and getImageByHash round-trips them', async () => {
    const { figma, ports } = setup();
    const bytes = new Uint8Array([10, 20, 30]);

    const handle = await figma.createImage(bytes);
    expect(ports.image.store.get(handle.hash)).toBe(bytes);

    const fetched = figma.getImageByHash(handle.hash);
    expect(await fetched!.getBytesAsync()).toEqual(bytes);
  });
});

describe('figma.clientStorage → runtime.storage', () => {
  it('round-trips getAsync / setAsync / keysAsync / deleteAsync', async () => {
    const { figma, ports } = setup();

    await figma.clientStorage.setAsync('k', { v: 1 });
    expect(await figma.clientStorage.getAsync('k')).toEqual({ v: 1 });
    expect(await figma.clientStorage.keysAsync()).toEqual(['k']);

    await figma.clientStorage.deleteAsync('k');
    expect(ports.kv.store.has('k')).toBe(false);
  });
});

describe('figma fonts → runtime.fonts', () => {
  it('loadFontAsync forwards (family, style) and listAvailableFontsAsync flattens by style', async () => {
    const { figma, ports } = setup();

    await figma.loadFontAsync({ family: 'Inter', style: 'Bold' });
    expect(ports.fonts.loaded).toEqual([{ family: 'Inter', style: 'Bold' }]);

    expect(await figma.listAvailableFontsAsync()).toEqual([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
    ]);
  });
});
