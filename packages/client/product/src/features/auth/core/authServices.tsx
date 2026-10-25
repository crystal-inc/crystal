import type { ProductSessionLifecycle } from '../productSessionLifecycle';
import { createContext, use, type ReactNode } from 'react';
import type { BrowserAuthSession } from '../authSession';
import { passwordAuthApi, type PasswordAuthApi } from '../api/passwordAuthApi';

interface AuthServices {
  readonly session: BrowserAuthSession;
  readonly api: PasswordAuthApi;
  readonly transitions?: ProductSessionLifecycle;
}

const AuthServicesContext = createContext<AuthServices | null>(null);

/**
 * Hands the auth hooks the session the COMPOSITION chose, rather than letting them reach for the
 * module singleton — so a test, or a host with its own session, is what the hooks actually talk
 * to. The API defaults to the product's own endpoints because it holds no state; a test passes
 * one over its own `fetch`.
 */
export function AuthServicesProvider({
  session,
  api = passwordAuthApi,
  children,
  transitions,
}: {
  readonly transitions?: ProductSessionLifecycle;
  readonly session: BrowserAuthSession;
  readonly api?: PasswordAuthApi;
  readonly children: ReactNode;
}) {
  return (
    <AuthServicesContext value={{ session, api, transitions }}>
      {children}
    </AuthServicesContext>
  );
}

export function useOptionalAuthServices(): AuthServices | null {
  return use(AuthServicesContext);
}

export function useAuthServices(): AuthServices {
  const services = useOptionalAuthServices();
  if (!services) {
    throw new Error('Auth hooks must be used within <AuthServicesProvider>');
  }
  return services;
}

export function useOptionalAuthTransitions() {
  return use(AuthServicesContext)?.transitions;
}
