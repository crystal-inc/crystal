import { vi } from 'vitest';
import { installClientHost, type LocalFileReference } from '@/platform';

export const pickLocalFiles = vi.fn<
  () => Promise<readonly LocalFileReference[]>
>(async () => []);

const cleanupHost = installClientHost({
  navigation: {
    currentPath: () => window.location.pathname,
    push: (path) => window.history.pushState(null, '', path),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  },
  files: { save: async () => 'saved', pickLocalFiles },
  renderer: {
    kind: 'wasm',
    load: async () => {
      throw new Error(
        'Render core is unavailable in the product DOM test host',
      );
    },
  },
  detachedRenderer: {
    createSession(): never {
      throw new Error(
        'Detached renderer is unavailable in the product DOM test host',
      );
    },
  },
  configureViewport: () => () => {},
});

if (import.meta.hot) import.meta.hot.dispose(cleanupHost);
