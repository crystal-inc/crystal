import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { installClientHost } from '@repo/product/platform';
import { RouterProvider } from '@/navigation/RouterProvider';
import { ApiProvider } from '@/shared/api/ApiProvider';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';

// Session bootstrap requires the same browser storage and locks as Product.
import '../../../../packages/client/product/__tests__/_setup/localStorage';
import '../../../../packages/client/product/__tests__/_setup/webLocks';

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
import { createImagePreparationWorker } from '../../src/host/image-preparation/imagePreparationClient';

describe('createWebHost', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('wires browser capabilities and the default renderer without accepting a foreign identity', () => {
    const host = createWebHost();

    expect(host).not.toHaveProperty('runtime');
    expect(host).not.toHaveProperty('os');
    expect(host.renderer.kind).toBe('wasm');
    const canvas = document.createElement('canvas');
    const callbacks = { onContextLost: vi.fn() };
    if (host.renderer.kind === 'wasm')
      void host.renderer.load(canvas, callbacks);
    // The editor's canvas hands its image preparation to the browser worker.
    expect(concreteLoadRenderCore).toHaveBeenCalledWith(canvas, callbacks, {
      imagePreparationWorker: createImagePreparationWorker,
    });
    expect(host.configureViewport(document)).toBeTypeOf('function');
    expect(host.sessionCarrier).toEqual({ kind: 'cookie' });
    expect(host.localLibrary).toBeUndefined();
    expect(host.detachedRenderer).toBe(productionDetachedRenderer);
    expect(createWebHost.toString()).not.toMatch(
      /buildId|isTauri|navigator\.userAgent|__TAURI__/,
    );
    const optionsAreTyped = (): void => {
      // @ts-expect-error build identity belongs to the detached session renderer
      createWebHost({ buildId: 'caller-owned' });
    };
    void optionsAreTyped;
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
    expect(host.renderer.kind).toBe('wasm');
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

  it('cleans up a browser download after success or a reported setup failure', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    class DownloadURL extends URL {
      static createObjectURL = vi
        .fn()
        .mockReturnValueOnce('blob:download')
        .mockReturnValueOnce('blob:missing-anchor')
        .mockReturnValueOnce('blob:blocked-insertion');
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal('URL', DownloadURL);
    try {
      const host = createWebHost();
      const save = () => host.files.save('hello', 'hello.txt', 'text/plain');

      await expect(save()).resolves.toBe('saved');
      expect(DownloadURL.createObjectURL).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
      expect(DownloadURL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
        'blob:download',
      );
      expect(document.querySelector('a[download="hello.txt"]')).toBeNull();

      const noDocument = new Error('document unavailable');
      const createElement = vi.spyOn(document, 'createElement');
      createElement.mockImplementationOnce(() => {
        throw noDocument;
      });
      await expect(save()).resolves.toBe('failed');
      expect(DownloadURL.revokeObjectURL).toHaveBeenNthCalledWith(
        2,
        'blob:missing-anchor',
      );
      expect(report).toHaveBeenLastCalledWith(
        'Browser file save failed',
        noDocument,
      );

      const anchor = document.createElement('a');
      const remove = vi.spyOn(anchor, 'remove');
      const blocked = new Error('insertion blocked');
      createElement.mockReturnValueOnce(anchor);
      vi.spyOn(document.body, 'appendChild').mockImplementationOnce(() => {
        throw blocked;
      });
      await expect(save()).resolves.toBe('failed');
      expect(remove).toHaveBeenCalledOnce();
      expect(anchor.isConnected).toBe(false);
      expect(DownloadURL.revokeObjectURL).toHaveBeenNthCalledWith(
        3,
        'blob:blocked-insertion',
      );
      expect(report).toHaveBeenLastCalledWith(
        'Browser file save failed',
        blocked,
      );
      expect(click).toHaveBeenCalledOnce();

      DownloadURL.createObjectURL.mockImplementationOnce(() => {
        throw new Error('blocked');
      });
      await expect(save()).resolves.toBe('failed');
      expect(DownloadURL.revokeObjectURL).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens and cleans up the browser picker after selection or cancellation', async () => {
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

    const cancelled = host.files.pickFiles({ selection: 'single' });
    const reopened =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(reopened).toBeInstanceOf(HTMLInputElement);
    expect(reopened?.multiple).toBe(false);
    expect(reopened).not.toBe(input);
    reopened?.dispatchEvent(new Event('cancel'));

    await expect(cancelled).resolves.toEqual({ status: 'cancelled' });
    expect(reopened?.isConnected).toBe(false);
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
  const requests: Array<{ url: string; query: string; hash: string }> = [];
  const session = createBrowserAuthSession({
    baseUrl: 'https://crystal.test',
    sessionCarrier: () => host.sessionCarrier,
    fetch: async (url) => {
      requests.push({
        url: String(url),
        query: window.location.search,
        hash: window.location.hash,
      });
      return new Response(null, { status: 401 });
    },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        createElement(RouterProvider, {
          children: createElement(ApiProvider, {
            children: createElement(AuthServicesProvider, {
              session,
              children: createElement(AuthBoundary, {
                children: createElement('p', null, 'product'),
              }),
            }),
          }),
        }),
      ),
    );
    await vi.waitFor(() => {
      expect(requests[0]).toEqual({
        url: 'https://crystal.test/auth/session',
        query: '',
        hash: '#token=protected-proof',
      });
      expect(container.textContent).toContain('Log in to Crystal');
    });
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
