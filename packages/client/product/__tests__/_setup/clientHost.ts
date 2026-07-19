import { installClientHost } from '@/platform';

const cleanupHost = installClientHost({
  runtime: 'web',
  os: 'browser',
  navigation: {
    currentPath: () => window.location.pathname,
    push: (path) => window.history.pushState(null, '', path),
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  },
  files: { save: async () => 'saved' },
  renderer: { kind: 'wasm' },
  configureViewport: () => () => {},
});

if (import.meta.hot) import.meta.hot.dispose(cleanupHost);
