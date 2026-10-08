import {
  createContext,
  useState,
  useCallback,
  use,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { isAuthRoute, parseRoute, routeToPath, type Route } from './routes';

interface RouterContextValue {
  route: Route;
  pendingTarget: Route | null;
  resumeAfterSignIn(): void;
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
  // This runs before any child renders/effects (including auth bootstrap). Fragments
  // survive reload but are never sent as HTTP request targets or Referer credentials.
  const readRoute = () => {
    const route = parseRoute(
      navigation.currentPath(),
      navigation.currentQuery(),
      navigation.currentHash(),
    );
    if (
      route.screen === 'invitation' &&
      new URLSearchParams(navigation.currentQuery()).has('token')
    ) {
      navigation.replace(routeToPath(route));
    }
    return route;
  };
  const [state, setState] = useState<{
    route: Route;
    pendingTarget: Route | null;
  }>(() => ({ route: readRoute(), pendingTarget: null }));
  const { route, pendingTarget } = state;
  const navigate = useCallback(
    (next: Route) => {
      navigation.push(routeToPath(next));
      setState((previous) => ({
        route: next,
        pendingTarget: isAuthRoute(next)
          ? (previous.pendingTarget ??
            (isAuthRoute(previous.route) ? null : previous.route))
          : null,
      }));
    },
    [navigation],
  );
  const resumeAfterSignIn = () => {
    if (!pendingTarget) return;
    navigation.replace(routeToPath(pendingTarget));
    setState({ route: pendingTarget, pendingTarget: null });
  };

  const back = useCallback(() => navigation.back(), [navigation]);
  const forward = useCallback(() => navigation.forward(), [navigation]);

  useMountEffect(() =>
    navigation.subscribe(() =>
      setState((previous) => {
        const next = readRoute();
        return {
          route: next,
          pendingTarget: isAuthRoute(next) ? previous.pendingTarget : null,
        };
      }),
    ),
  );

  return (
    <RouterContext
      value={{
        route,
        pendingTarget,
        resumeAfterSignIn,
        navigate,
        back,
        forward,
      }}
    >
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
