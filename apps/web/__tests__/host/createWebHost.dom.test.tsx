import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { installClientHost } from '@repo/product/platform';
import { RouterProvider } from '@/navigation/RouterProvider';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { createBrowserAuthSession } from '@/features/auth/authSession';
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
    expect(host.localLibrary).toBeUndefined();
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

// Exercise the actual host history adapter with the actual auth bootstrap owner.
it('removes the invitation query before the first authentication network dispatch', async () => {
  const actEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/invitations?token=protected-proof');
  const historyLength = window.history.length;
  const host = createWebHost();
  const restoreHost = installClientHost(host);
  const requests: string[] = [];
  const session = createBrowserAuthSession({
    baseUrl: 'https://crystal.test',
    sessionCarrier: () => host.sessionCarrier,
    fetch: async (url) => {
      expect(window.location.search).toBe('');
      expect(window.location.hash).toBe('#token=protected-proof');
      requests.push(String(url));
      return new Promise<Response>(() => {});
    },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        createElement(
          RouterProvider,
          null,
          createElement(
            AuthServicesProvider,
            { session },
            createElement(
              AuthBoundary,
              null,
              createElement('p', null, 'product'),
            ),
          ),
        ),
      ),
    );
    expect(requests.length).toBeGreaterThan(0);
    expect(window.history.length).toBe(historyLength);
    expect(createWebHost().navigation.currentHash()).toBe(
      '#token=protected-proof',
    );
  } finally {
    await act(async () => root.unmount());
    container.remove();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', actEnvironment);
    restoreHost();
    window.history.replaceState(null, '', '/');
  }
});

it('shares the actual browser product origin', () => {
  expect(createWebHost().publicApplicationOrigin?.()).toBe(
    window.location.origin,
  );
});

it.each(['directory', 'file-or-directory'] as const)(
  'declines %s context without opening a browser file input',
  async (kind) => {
    const createElement = vi.spyOn(document, 'createElement');
    expect(
      await createWebHost().files.pickFiles({
        kind,
        selection: 'single',
      }),
    ).toEqual({ status: 'failed', code: 'unavailable', retryable: false });
    expect(createElement).not.toHaveBeenCalledWith('input');
  },
);
