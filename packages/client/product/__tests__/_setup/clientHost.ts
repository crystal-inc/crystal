import { vi } from 'vitest';
import {
  installClientHost,
  type LocalFileDragEvent,
  type LocalFileReference,
} from '@/platform';

export const pickLocalFiles = vi.fn<
  () => Promise<readonly LocalFileReference[]>
>(async () => []);

let localFileDragListener: ((event: LocalFileDragEvent) => void) | undefined;

export const subscribeLocalFileDrag = vi.fn(
  async (listener: (event: LocalFileDragEvent) => void) => {
    localFileDragListener = listener;
    return () => {
      if (localFileDragListener === listener) localFileDragListener = undefined;
    };
  },
);

export function emitLocalFileDrag(event: LocalFileDragEvent): void {
  localFileDragListener?.(event);
}

export function resetLocalFileDrag(): void {
  localFileDragListener = undefined;
  subscribeLocalFileDrag.mockClear();
}

const cleanupHost = installClientHost({
  navigation: {
    currentPath: () => window.location.pathname,
    currentQuery: () => window.location.search,
    push: (path) => window.history.pushState(null, '', path),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  },
  files: {
    save: async () => 'saved',
    pickLocalFiles,
    subscribeLocalFileDrag,
  },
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
  sessionCarrier: { kind: 'cookie' },
});

if (import.meta.hot) import.meta.hot.dispose(cleanupHost);
