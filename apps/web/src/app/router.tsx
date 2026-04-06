import { useState, useEffect, useCallback } from 'react';

type Route =
  | { screen: 'picker' }
  | { screen: 'editor'; workspaceId: string };

function parseRoute(path: string): Route {
  const match = path.match(/^\/editor\/(.+)$/);
  if (match) return { screen: 'editor', workspaceId: match[1] };
  return { screen: 'picker' };
}

export function useRouter() {
  const [route, setRouteState] = useState<Route>(() =>
    parseRoute(window.location.pathname),
  );

  const navigate = useCallback((route: Route) => {
    const path = route.screen === 'editor' ? `/editor/${route.workspaceId}` : '/';
    window.history.pushState(null, '', path);
    setRouteState(route);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setRouteState(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  return { route, navigate };
}

export type { Route };
