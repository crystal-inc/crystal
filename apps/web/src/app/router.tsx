import { createContext, useState, useCallback, use, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';

// ── Route definitions ──────────────────────────────────────────────
// Add new screens here — define a route entry + its path pattern.

type Route =
  | { screen: 'picker' }
  | { screen: 'editor'; workspaceId: string }
  | { screen: 'bench'; sceneId: string }
  | { screen: 'spike-tiling'; sceneId: string }
  | { screen: 'spike-skia' }
  | { screen: 'spike-caret' }
  | { screen: 'spike-chrome' }
  | { screen: 'spike-integration' }
  | { screen: 'spike-rendercore-engine' }
  | { screen: 'spike-shadow-ssim' }
  | { screen: 'spike-flip-gate' };

interface RoutePattern {
  match: (path: string) => Route | null;
  toPath: (route: Route) => string | null;
}

const routePatterns: RoutePattern[] = [
  // Dev-only Skia/WASM renderer spike (#0a).
  {
    match: (path) => (path === '/spike-skia' ? { screen: 'spike-skia' } : null),
    toPath: (route) => (route.screen === 'spike-skia' ? '/spike-skia' : null),
  },
  // Dev-only phase-5 GATE-2 caret spike.
  {
    match: (path) => (path === '/spike-caret' ? { screen: 'spike-caret' } : null),
    toPath: (route) => (route.screen === 'spike-caret' ? '/spike-caret' : null),
  },
  // Dev-only phase-7 GATE-7 chrome-pass spike.
  {
    match: (path) => (path === '/spike-chrome' ? { screen: 'spike-chrome' } : null),
    toPath: (route) => (route.screen === 'spike-chrome' ? '/spike-chrome' : null),
  },
  // Dev-only phase-9 9a end-to-end live-doc integration spike (GATE-ZERO).
  {
    match: (path) => (path === '/spike-integration' ? { screen: 'spike-integration' } : null),
    toPath: (route) => (route.screen === 'spike-integration' ? '/spike-integration' : null),
  },
  // Dev-only phase-9 9b.9 forked-engine validation (the capstone proof).
  {
    match: (path) =>
      path === '/spike-rendercore-engine' ? { screen: 'spike-rendercore-engine' } : null,
    toPath: (route) =>
      route.screen === 'spike-rendercore-engine' ? '/spike-rendercore-engine' : null,
  },
  // Dev-only phase-9 9c.1 shadow render + SSIM dual-render parity harness.
  {
    match: (path) =>
      path === '/spike-shadow-ssim' ? { screen: 'spike-shadow-ssim' } : null,
    toPath: (route) =>
      route.screen === 'spike-shadow-ssim' ? '/spike-shadow-ssim' : null,
  },
  // Dev-only phase-9 9d.1 flip gate harness (latency / pacing / IME).
  {
    match: (path) =>
      path === '/spike-flip-gate' ? { screen: 'spike-flip-gate' } : null,
    toPath: (route) =>
      route.screen === 'spike-flip-gate' ? '/spike-flip-gate' : null,
  },
  // Dev-only tiling-renderer spike (D.6) — must match before the editor pattern.
  {
    match: (path) => {
      const m = path.match(/^\/spike-tiling\/(.+)$/);
      return m ? { screen: 'spike-tiling', sceneId: m[1] } : null;
    },
    toPath: (route) =>
      route.screen === 'spike-tiling' ? `/spike-tiling/${route.sceneId}` : null,
  },
  // Dev-only perf-baseline harness — must match before the editor pattern.
  {
    match: (path) => {
      const m = path.match(/^\/bench\/(.+)$/);
      return m ? { screen: 'bench', sceneId: m[1] } : null;
    },
    toPath: (route) => (route.screen === 'bench' ? `/bench/${route.sceneId}` : null),
  },
  {
    match: (path) => {
      const m = path.match(/^\/editor\/(.+)$/);
      return m ? { screen: 'editor', workspaceId: m[1] } : null;
    },
    toPath: (route) =>
      route.screen === 'editor' ? `/editor/${route.workspaceId}` : null,
  },
  // Fallback — must be last
  {
    match: () => ({ screen: 'picker' }),
    toPath: (route) => (route.screen === 'picker' ? '/' : null),
  },
];

function parseRoute(path: string): Route {
  for (const pattern of routePatterns) {
    const route = pattern.match(path);
    if (route) return route;
  }
  return { screen: 'picker' };
}

function routeToPath(route: Route): string {
  for (const pattern of routePatterns) {
    const path = pattern.toPath(route);
    if (path != null) return path;
  }
  return '/';
}

// ── Context ────────────────────────────────────────────────────────

interface RouterContextValue {
  route: Route;
  navigate: (route: Route) => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(window.location.pathname),
  );

  const navigate = useCallback((next: Route) => {
    const path = routeToPath(next);
    window.history.pushState(null, '', path);
    setRoute(next);
  }, []);

  useMountEffect(() => {
    const handlePopState = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  });

  return (
    <RouterContext value={{ route, navigate }}>
      {children}
    </RouterContext>
  );
}

export function useNavigation() {
  const ctx = use(RouterContext);
  if (!ctx) {
    throw new Error('useNavigation must be used within <RouterProvider>');
  }
  return ctx;
}

export type { Route };
