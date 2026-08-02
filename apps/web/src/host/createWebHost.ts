import type { ClientHost, NavigationHost } from '@repo/product/platform';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { downloadBlob } from './downloadBlob';
import { loadRenderCore } from './loadRenderCore.web';

function createBrowserNavigation(): NavigationHost {
  return {
    currentPath: () => window.location.pathname,
    push(path) {
      window.history.pushState(null, '', path);
    },
    back() {
      window.history.back();
    },
    forward() {
      window.history.forward();
    },
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  };
}

interface CreateWebHostOptions {
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
}

const unavailableDetachedRenderer: SceneRasterizerHostFactoryV1 = Object.freeze({
  createSession(): never {
    throw new Error('Detached web renderer is unavailable');
  },
});

export function createWebHost(options: CreateWebHostOptions = {}): ClientHost {
  return {
    navigation: createBrowserNavigation(),
    files: {
      async save(data, filename, mimeType) {
        try {
          downloadBlob(data, filename, mimeType);
          return 'saved';
        } catch (error) {
          console.error('Browser file save failed', error);
          return 'failed';
        }
      },
    },
    renderer: { kind: 'wasm', load: loadRenderCore },
    detachedRenderer:
      options.detachedRenderer ?? unavailableDetachedRenderer,
    configureViewport: () => () => {},
  };
}
