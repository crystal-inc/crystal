import { createContext, useState, useCallback, use, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { parseRoute, routeToPath, type Route } from './routes';

interface RouterContextValue {
  route: Route;
  navigate(route: Route): void;
  /** Step back through the HOST's history stack (browser or webview). The
   *  `popstate` subscription below feeds the resulting route back into state. */
  back(): void;
  /** Step forward through the host's history stack. */
  forward(): void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const navigation = getClientHost().navigation;
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(navigation.currentPath(), navigation.currentQuery()),
  );

  const navigate = useCallback(
    (next: Route) => {
      navigation.push(routeToPath(next));
      setRoute(next);
    },
    [navigation],
  );

  const back = useCallback(() => navigation.back(), [navigation]);
  const forward = useCallback(() => navigation.forward(), [navigation]);

  useMountEffect(() =>
    navigation.subscribe(() =>
      setRoute(parseRoute(navigation.currentPath(), navigation.currentQuery())),
    ),
  );

  return (
    <RouterContext value={{ route, navigate, back, forward }}>
      {children}
    </RouterContext>
  );
}

export function useNavigation(): RouterContextValue {
  const context = use(RouterContext);
  if (!context) {
    throw new Error('useNavigation must be used within <RouterProvider>');
  }
  return context;
}

export type { Route };
