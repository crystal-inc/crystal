import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';

const {
  concreteLoadRenderCore,
  productionDetachedRenderer,
  createProductionDetachedRenderer,
} = vi.hoisted(() => {
  const productionDetachedRenderer = Object.freeze({
    createSession: vi.fn(),
  });
  return {
    concreteLoadRenderCore: vi.fn(),
    productionDetachedRenderer,
    createProductionDetachedRenderer: vi.fn(() => productionDetachedRenderer),
  };
});

vi.mock('../../src/host/loadRenderCore.web', () => ({
  loadRenderCore: concreteLoadRenderCore,
}));

vi.mock(
  '../../src/host/detached-renderer/createDetachedRenderCoreHost.web',
  () => ({
    createDetachedRenderCoreHost: createProductionDetachedRenderer,
  }),
);

import { createWebHost } from '../../src/host/createWebHost';

describe('createWebHost', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('provides browser capabilities without exposing target identity', () => {
    const host = createWebHost();

    expect(host).not.toHaveProperty('runtime');
    expect(host).not.toHaveProperty('os');
    expect(host.renderer).toEqual({
      kind: 'wasm',
      load: concreteLoadRenderCore,
    });
    expect(host.configureViewport(document)).toBeTypeOf('function');
    expect(host.sessionCarrier).toEqual({ kind: 'cookie' });
  });

  it('installs the production detached web renderer by default', () => {
    const host = createWebHost();

    expect(host.detachedRenderer).toBe(productionDetachedRenderer);
    expect(Object.isFrozen(host.detachedRenderer)).toBe(true);
    expect(host.detachedRenderer).not.toHaveProperty('session');
    expect(host.detachedRenderer).not.toHaveProperty('renderer');
  });

  it('preserves a focused detached-renderer override by reference', () => {
    const detachedRenderer: SceneRasterizerHostFactoryV1 = {
      createSession(): never {
        throw new Error('injected detached renderer');
      },
    };

    const host = createWebHost({ detachedRenderer });

    expect(host.detachedRenderer).toBe(detachedRenderer);
    expect(Object.isFrozen(detachedRenderer)).toBe(false);
    expect(host.renderer).toEqual({
      kind: 'wasm',
      load: concreteLoadRenderCore,
    });
  });

  it('does not accept caller-supplied renderer identity', () => {
    const compileOnly = (): void => {
      // @ts-expect-error build identity belongs to the detached session renderer
      createWebHost({ buildId: 'caller-owned' });
    };
    expect(compileOnly).toBeTypeOf('function');
    expect(createWebHost.toString()).not.toMatch(
      /buildId|isTauri|navigator\.userAgent|__TAURI__/,
    );
  });

  it('binds navigation to browser history and popstate', () => {
    const host = createWebHost();
    const listener = vi.fn();
    const unsubscribe = host.navigation.subscribe(listener);

    host.navigation.push('/editor/demo');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(host.navigation.currentPath()).toBe('/editor/demo');
    expect(host.navigation.currentQuery()).toBe('');

    // A mailed auth link carries its token in the query, which the path alone would drop.
    host.navigation.push('/auth/confirm?token=from-mail');
    expect(host.navigation.currentPath()).toBe('/auth/confirm');
    expect(host.navigation.currentQuery()).toBe('?token=from-mail');
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(listener).toHaveBeenCalledOnce();
  });

  it('persists with a transient browser download and reports failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const host = createWebHost();

    await expect(
      host.files.save('hello', 'hello.txt', 'text/plain'),
    ).resolves.toBe('saved');
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');

    createObjectURL.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    await expect(
      host.files.save('hello', 'hello.txt', 'text/plain'),
    ).resolves.toBe('failed');
  });

  it('opens a connected browser picker with normalized filters and multiple selection', async () => {
    const click = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(() => {});
    const host = createWebHost();

    const pending = host.files.pickFiles({
      selection: 'multiple',
      filters: [
        {
          label: 'Images',
          extensions: ['png', 'svg'],
          mediaTypes: ['image/png'],
        },
      ],
    });
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    expect(input).not.toBeNull();
    expect(input?.isConnected).toBe(true);
    expect(input?.multiple).toBe(true);
    expect(input?.accept).toBe('.png,.svg,image/png');
    expect(click).toHaveBeenCalledOnce();

    const first = new File(['one'], 'one.png', { type: 'image/png' });
    const second = new File(['two'], 'two.svg', { type: 'image/svg+xml' });
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [first, second],
    });
    input?.dispatchEvent(new Event('change'));

    const result = await pending;
    expect(result.status).toBe('selected');
    if (result.status !== 'selected')
      throw new Error('Expected selected files');
    await expect(result.files[0].toFile()).resolves.toBe(first);
    await expect(result.files[1].toFile()).resolves.toBe(second);
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('reports browser picker cancellation and removes the transient input', async () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const pending = createWebHost().files.pickFiles({ selection: 'single' });
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    input?.dispatchEvent(new Event('cancel'));

    await expect(pending).resolves.toEqual({ status: 'cancelled' });
    expect(input?.isConnected).toBe(false);
  });
});

describe('Open in browser', () => {
  afterEach(() => vi.restoreAllMocks());

  it('opens local HTML in a new tab with its opener disconnected and keeps reload working', async () => {
    const tab = {
      opener: window,
      closed: false,
      location: { replace: vi.fn() },
      close: vi.fn(),
    };
    const popup = vi
      .spyOn(window, 'open')
      .mockReturnValue(tab as unknown as Window);
    const createObjectURL = vi.fn(() => 'blob:frame-preview');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const host = createWebHost();
    await host.htmlPreview!.open('<!doctype html><title>Frame</title>');
    expect(popup).toHaveBeenCalledWith('about:blank', '_blank');
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).toHaveBeenCalledWith('blob:frame-preview');
    expect(createObjectURL.mock.calls[0]![0]).toBeInstanceOf(Blob);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    host.htmlPreview!.dispose?.();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:frame-preview');
  });

  it('reports a blocked popup without allocating a preview URL', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const createObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL });
    const host = createWebHost();
    await expect(
      host.htmlPreview!.open('<title>Frame</title>'),
    ).rejects.toThrow('pop-up');
    expect(createObjectURL).not.toHaveBeenCalled();
    host.htmlPreview!.dispose?.();
  });

  it('releases preview bytes when its tab closes', async () => {
    vi.useFakeTimers();
    try {
      const tab = {
        opener: window,
        closed: false,
        location: { replace: vi.fn() },
        close: vi.fn(),
      };
      vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
      const revokeObjectURL = vi.fn();
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:closed-preview'),
        revokeObjectURL,
      });
      const host = createWebHost();
      await host.htmlPreview!.open('<title>Frame</title>');
      tab.closed = true;
      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:closed-preview');
      host.htmlPreview!.dispose?.();
    } finally {
      vi.useRealTimers();
    }
  });
});

it('keeps previews usable when the editor is restored from the back/forward cache', async () => {
  const tab = {
    opener: window,
    closed: false,
    location: { replace: vi.fn() },
    close: vi.fn(),
  };
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  const revokeObjectURL = vi.fn();
  Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:bfcache-preview'),
    revokeObjectURL,
  });
  const host = createWebHost();
  try {
    await host.htmlPreview!.open('<title>First frame</title>');
    window.dispatchEvent(
      new PageTransitionEvent('pagehide', { persisted: true }),
    );
    expect(revokeObjectURL).not.toHaveBeenCalled();
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    );
    await expect(
      host.htmlPreview!.open('<title>Second frame</title>'),
    ).resolves.toBeUndefined();
  } finally {
    host.htmlPreview!.dispose?.();
    vi.restoreAllMocks();
  }
});
