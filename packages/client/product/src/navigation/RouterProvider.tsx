import {
  createContext,
  useState,
  useRef,
  useCallback,
  use,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { isAuthRoute, parseRoute, routeToPath, type Route } from './routes';

/** A captured navigation can also guard selection work before its completion. */
export type NavigationIntent = ((route: Route) => void) & {
  isCurrent(): boolean;
};

interface RouterContextValue {
  route: Route;
  pendingTarget: Route | null;
  resumeAfterSignIn(): void;
  /** Claim a user intent; completion navigates only while that exact intent is current. */
  captureNavigation(): NavigationIntent;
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
  const revision = useRef(0);
  const alive = useRef(false);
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
      revision.current += 1;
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
    if (!pendingTarget && !isAuthRoute(route)) return;
    const target: Route = pendingTarget ?? { screen: 'dashboard' };
    revision.current += 1;
    navigation.replace(routeToPath(target));
    setState({ route: target, pendingTarget: null });
  };

  const captureNavigation = useCallback(() => {
    const intent = ++revision.current;
    const isCurrent = () => alive.current && revision.current === intent;
    return Object.assign(
      (next: Route) => {
        if (isCurrent()) navigate(next);
      },
      { isCurrent },
    );
  }, [navigate]);
  const back = useCallback(() => {
    revision.current += 1;
    navigation.back();
  }, [navigation]);
  const forward = useCallback(() => {
    revision.current += 1;
    navigation.forward();
  }, [navigation]);

  useMountEffect(() => {
    alive.current = true;
    const unsubscribe = navigation.subscribe(() => {
      revision.current += 1;
      setState((previous) => {
        const next = readRoute();
        return {
          route: next,
          pendingTarget: isAuthRoute(next) ? previous.pendingTarget : null,
        };
      });
    });
    return () => {
      alive.current = false;
      revision.current += 1;
      unsubscribe();
    };
  });

  return (
    <RouterContext
      value={{
        route,
        pendingTarget,
        resumeAfterSignIn,
        captureNavigation,
        navigate,
        back,
        forward,
      }}
    >
      {children}
    </RouterContext>
  );
}

export function useOptionalNavigation(): RouterContextValue | null {
  return use(RouterContext);
}

export function useNavigation(): RouterContextValue {
  const context = use(RouterContext);
  if (!context) {
    throw new Error('useNavigation must be used within <RouterProvider>');
  }
  return context;
}

export type { Route };
