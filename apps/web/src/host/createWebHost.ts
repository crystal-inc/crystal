import type { ClientHost, NavigationHost } from '@repo/product/platform';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createDetachedRenderCoreHost } from './detached-renderer/createDetachedRenderCoreHost.web';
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
    detachedRenderer: options.detachedRenderer ?? createDetachedRenderCoreHost(),
    // TODO: `localBridge` is deliberately absent. A page cannot listen for an
    // incoming connection, so canvas sync cannot reach a design tool running on
    // this machine from here at all. The capability is OPTIONAL on `ClientHost`
    // precisely so this omission is the whole statement: calling the sync entry
    // point from web code does not compile, and the product reports a typed
    // unavailability instead of offering a control that could never work.
    configureViewport: () => () => {},
  };
}
