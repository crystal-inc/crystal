import type { ClientHost, NavigationHost } from '@repo/product/platform';
import { downloadBlob } from './downloadBlob';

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

export function createWebHost(): ClientHost {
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
    renderer: { kind: 'wasm' },
    configureViewport: () => () => {},
  };
}
