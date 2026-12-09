import { describe, it, expect, vi } from 'vitest';
import { figmaSessionFacade } from '../../../../src/frontends/facade/figma/figmaFacade';
import { makeSideChannelRuntime } from '../_fakeSideChannelRuntime';
import { stubActionRunner } from '../_fakeUi';

/**
 * R5 layer D — the figma side-channel façade. `figma.notify` / `figma.viewport` /
 * `figma.createImage` / `figma.clientStorage` / `figma.loadFontAsync` map onto the
 * neutral `runtime.*` capabilities. Each capability is REAL (over a fake port), so
 * these assert the whole figma-dialect → capability → port path.
 */
function setup() {
  const { runtime, ports } = makeSideChannelRuntime([
    { family: 'Inter', styles: ['Regular', 'Bold'] },
    { family: 'Roboto', styles: ['Medium'] },
  ]);
  const figma = figmaSessionFacade(runtime, stubActionRunner());
  return { figma, ports, runtime };
}

describe('figma.notify → runtime.notify', () => {
  it('maps message + timeout/error/button (timeout → timeoutMs) and returns a cancel handle', () => {
    const { figma, ports } = setup();
    const action = (): void => {};

    const bareHandle = figma.notify('hi');
    expect(ports.notify.calls).toStrictEqual([
      {
        message: 'hi',
        opts: { timeoutMs: undefined, error: undefined, button: undefined },
      },
    ]);
    bareHandle.cancel();
    expect(ports.notify.cancels).toBe(1);

    const configuredHandle = figma.notify('Saved', {
      timeout: 2000,
      error: false,
      button: { text: 'Undo', action },
    });
    expect(ports.notify.calls[1]).toEqual({
      message: 'Saved',
      opts: { timeoutMs: 2000, error: false, button: { text: 'Undo', action } },
    });
    configuredHandle.cancel();
    expect(ports.notify.cancels).toBe(2);

    figma.notify('Oops', {
      timeout: 3000,
      error: true,
      button: { text: 'Undo', action },
    });
    expect(ports.notify.calls[2]).toEqual({
      message: 'Oops',
      opts: { timeoutMs: 3000, error: true, button: { text: 'Undo', action } },
    });
  });
});

describe('figma.viewport → runtime.viewport', () => {
  it('reads and writes center + zoom, and scrollAndZoomIntoView frames node ids', () => {
    const { figma, ports } = setup();

    expect(figma.viewport.center).toEqual({ x: 10, y: 20 });
    expect(figma.viewport.zoom).toBe(1);
    Object.assign(ports.viewport.state, { x: 100, y: 200, zoom: 1.5 });
    expect(figma.viewport.center).toEqual({ x: 100, y: 200 });
    expect(figma.viewport.zoom).toBe(1.5);

    figma.viewport.center = { x: 42, y: -7 };
    figma.viewport.zoom = 2;
    expect(ports.viewport.state).toEqual({ x: 42, y: -7, zoom: 2 });
    expect(figma.viewport.center).toEqual({ x: 42, y: -7 });
    expect(figma.viewport.zoom).toBe(2);

    figma.viewport.scrollAndZoomIntoView(['n1', 'n2', 'n3']);
    expect(ports.viewport.focused).toEqual([['n1', 'n2', 'n3']]);
  });
});

describe('figma.createImage / getImageByHash → runtime.image', () => {
  it('createImage registers bytes (async) and getImageByHash round-trips them', async () => {
    const { figma, ports } = setup();
    const getBytes = vi.spyOn(ports.image, 'get');
    const unknown = figma.getImageByHash('sha-does-not-exist');
    expect(getBytes).not.toHaveBeenCalled();
    expect(await unknown!.getBytesAsync()).toBeNull();
    expect(getBytes.mock.calls).toEqual([['sha-does-not-exist']]);

    const bytes = new Uint8Array([10, 20, 30]);

    const handle = await figma.createImage(bytes);
    expect(typeof handle.hash).toBe('string');
    expect(ports.image.store.get(handle.hash)).toBe(bytes);
    expect(await handle.getBytesAsync()).toEqual(bytes);

    const fetched = figma.getImageByHash(handle.hash);
    expect(fetched?.hash).toBe(handle.hash);
    expect(getBytes.mock.calls).toEqual([
      ['sha-does-not-exist'],
      [handle.hash],
    ]);
    expect(await fetched!.getBytesAsync()).toEqual(bytes);
    expect(getBytes.mock.calls).toEqual([
      ['sha-does-not-exist'],
      [handle.hash],
      [handle.hash],
    ]);
  });
});

describe('figma.clientStorage → runtime.storage', () => {
  it('round-trips getAsync / setAsync / keysAsync / deleteAsync', async () => {
    const { figma, ports } = setup();

    await figma.clientStorage.setAsync('k', { v: 1 });
    await figma.clientStorage.setAsync('count', 3);
    expect(await figma.clientStorage.getAsync('k')).toEqual({ v: 1 });
    expect(await figma.clientStorage.getAsync('count')).toBe(3);
    expect((await figma.clientStorage.keysAsync()).sort()).toEqual([
      'count',
      'k',
    ]);

    await figma.clientStorage.deleteAsync('k');
    expect(ports.kv.store.has('k')).toBe(false);
    expect(await figma.clientStorage.getAsync('k')).toBeUndefined();
    expect(await figma.clientStorage.keysAsync()).toEqual(['count']);
  });
});

describe('figma fonts → runtime.fonts', () => {
  it('loadFontAsync forwards (family, style) and listAvailableFontsAsync flattens by style', async () => {
    const { figma, ports, runtime } = setup();

    await runtime.fonts.awaitReady();
    expect(ports.fonts.readyCalls).toBe(1);
    await figma.loadFontAsync({ family: 'Inter', style: 'Bold' });
    expect(ports.fonts.loaded).toEqual([{ family: 'Inter', style: 'Bold' }]);

    expect(await figma.listAvailableFontsAsync()).toEqual([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
      { family: 'Roboto', style: 'Medium' },
    ]);
  });
});
