import { env } from '@/env';

export type BrowserAuthRole = 'user' | 'admin' | 'service';

export interface BrowserAuthPrincipal {
  readonly userId: string;
  readonly sessionId: string;
  readonly email: string;
  readonly roles: readonly BrowserAuthRole[];
}

/**
 * A provider the SERVER publishes. The product never names one, never assembles a provider URL,
 * and never assumes one exists — an empty list is a configuration answer, not a bug to paper over.
 */
export interface BrowserAuthProvider {
  readonly provider: string;
  readonly displayName: string;
  readonly startUrl: string;
}

export type BrowserAuthSnapshot =
  | Readonly<{ status: 'bootstrapping' }>
  | Readonly<{
      status: 'authenticated';
      principal: BrowserAuthPrincipal;
      /** Epoch ms the access credential stops verifying — the server's number, never a guess. */
      expiresAt: number;
      /** Epoch ms after which a refresh should be scheduled. Also the server's number. */
      refreshAfter: number;
      providers: readonly BrowserAuthProvider[];
    }>
  | Readonly<{ status: 'unauthenticated' }>
  | Readonly<{ status: 'failed'; error: string }>;

export interface RpcSessionAuthority {
  /** Wait for any credential rotation before preparing a request. */
  getCsrfToken(): Promise<string>;
  invalidate(): void;
}

export interface BrowserAuthSession extends RpcSessionAuthority {
  requireCsrfToken(): string;
  getSnapshot(): BrowserAuthSnapshot;
  /** The providers the server last published, or an empty list when it published none. */
  getProviders(): readonly BrowserAuthProvider[];
  subscribe(listener: () => void): () => void;
  bootstrap(): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  requireRealtimeProtocols(): Promise<readonly [string, string]>;
}

type BrowserFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export class AuthSessionUnavailableError extends Error {
  constructor() {
    super('Authenticated browser session is not ready');
    this.name = 'AuthSessionUnavailableError';
  }
}

const BOOTSTRAPPING = Object.freeze({
  status: 'bootstrapping',
}) satisfies BrowserAuthSnapshot;
const UNAUTHENTICATED = Object.freeze({
  status: 'unauthenticated',
}) satisfies BrowserAuthSnapshot;
const ROLE = new Set<BrowserAuthRole>(['user', 'admin', 'service']);

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 8_192;
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

function epochMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The ONE reading of a server-published provider list, shared by the session payload and the
 * signed-out `GET /auth/providers` answer so the two can never accept different shapes. `null`
 * for anything the server did not shape exactly — a caller reports it rather than guessing.
 */
export function parseAuthProviders(
  value: unknown,
): readonly BrowserAuthProvider[] | null {
  if (!Array.isArray(value) || value.length > 16) return null;
  const providers: BrowserAuthProvider[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const fields = entry as Record<string, unknown>;
    if (
      !hasExactKeys(fields, ['provider', 'displayName', 'startUrl']) ||
      !nonEmptyString(fields.provider) ||
      !nonEmptyString(fields.displayName) ||
      !nonEmptyString(fields.startUrl)
    ) {
      return null;
    }
    providers.push(
      Object.freeze({
        provider: fields.provider,
        displayName: fields.displayName,
        startUrl: fields.startUrl,
      }),
    );
  }
  return Object.freeze(providers);
}

function parseProviders(value: unknown): readonly BrowserAuthProvider[] {
  const providers = parseAuthProviders(value);
  if (providers === null) throw new Error('AUTH_SESSION_PROVIDERS_INVALID');
  return providers;
}

function parseSessionPayload(value: unknown): Readonly<{
  principal: BrowserAuthPrincipal;
  csrfToken: string;
  expiresAt: number;
  refreshAfter: number;
  providers: readonly BrowserAuthProvider[];
}> {
  if (!value || typeof value !== 'object') {
    throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
  }
  const record = value as Record<string, unknown>;
  if (
    !hasExactKeys(record, [
      'principal',
      'csrfToken',
      'expiresAt',
      'refreshAfter',
      'providers',
    ])
  ) {
    throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
  }
  const principal = record.principal;
  if (!principal || typeof principal !== 'object') {
    throw new Error('AUTH_SESSION_PRINCIPAL_INVALID');
  }
  const fields = principal as Record<string, unknown>;
  if (!hasExactKeys(fields, ['userId', 'sessionId', 'email', 'roles'])) {
    throw new Error('AUTH_SESSION_PRINCIPAL_INVALID');
  }
  if (
    !nonEmptyString(fields.userId) ||
    !nonEmptyString(fields.sessionId) ||
    !nonEmptyString(fields.email) ||
    !Array.isArray(fields.roles) ||
    fields.roles.length === 0 ||
    !fields.roles.every(
      (role): role is BrowserAuthRole =>
        typeof role === 'string' && ROLE.has(role as BrowserAuthRole),
    ) ||
    !nonEmptyString(record.csrfToken) ||
    !epochMs(record.expiresAt) ||
    !epochMs(record.refreshAfter)
  ) {
    throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
  }
  return Object.freeze({
    principal: Object.freeze({
      userId: fields.userId,
      sessionId: fields.sessionId,
      email: fields.email,
      roles: Object.freeze([...fields.roles]),
    }),
    csrfToken: record.csrfToken,
    expiresAt: record.expiresAt,
    refreshAfter: record.refreshAfter,
    providers: parseProviders(record.providers),
  });
}

export function createBrowserAuthSession(
  input: Readonly<{
    baseUrl: string;
    fetch?: BrowserFetch;
  }>,
): BrowserAuthSession {
  const fetchRequest = input.fetch ?? globalThis.fetch;
  const listeners = new Set<() => void>();
  let snapshot: BrowserAuthSnapshot = BOOTSTRAPPING;
  let csrfToken: string | null = null;
  let providers: readonly BrowserAuthProvider[] = Object.freeze([]);
  let bootstrapInFlight: Promise<void> | null = null;
  let refreshInFlight: Promise<void> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let authorityGeneration = 0;

  const cancelRefreshTimer = (): void => {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = null;
  };

  const publish = (next: BrowserAuthSnapshot): void => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const clearAuthority = (next: BrowserAuthSnapshot): void => {
    authorityGeneration += 1;
    cancelRefreshTimer();
    refreshInFlight = null;
    csrfToken = null;
    publish(next);
  };

  const loadSession = async (): Promise<void> => {
    const generation = authorityGeneration;
    try {
      const response = await fetchRequest(`${input.baseUrl}/auth/session`, {
        credentials: 'include',
      });
      if (generation !== authorityGeneration) return;
      if (response.status === 401) {
        clearAuthority(UNAUTHENTICATED);
        return;
      }
      if (!response.ok) {
        clearAuthority(
          Object.freeze({
            status: 'failed',
            error: `AUTH_SESSION_HTTP_${response.status}`,
          }),
        );
        return;
      }
      const authenticated = parseSessionPayload(await response.json());
      if (generation !== authorityGeneration) return;
      csrfToken = authenticated.csrfToken;
      providers = authenticated.providers;
      cancelRefreshTimer();
      refreshTimer = setTimeout(
        () => {
          refreshTimer = null;
          void refresh().catch(() => undefined);
        },
        Math.max(0, authenticated.refreshAfter - Date.now()),
      );
      publish(
        Object.freeze({
          status: 'authenticated',
          principal: authenticated.principal,
          expiresAt: authenticated.expiresAt,
          refreshAfter: authenticated.refreshAfter,
          providers: authenticated.providers,
        }),
      );
    } catch (error) {
      if (generation !== authorityGeneration) return;
      clearAuthority(
        Object.freeze({
          status: 'failed',
          error: error instanceof Error ? error.message : 'AUTH_SESSION_FAILED',
        }),
      );
    }
  };

  const requireCsrfToken = (): string => {
    if (snapshot.status !== 'authenticated' || csrfToken === null) {
      throw new AuthSessionUnavailableError();
    }
    return csrfToken;
  };

  const refresh = async (): Promise<void> => {
    if (refreshInFlight) return refreshInFlight;
    const proof = requireCsrfToken();
    const generation = authorityGeneration;
    cancelRefreshTimer();
    const pending = (async () => {
      try {
        const response = await fetchRequest(
          `${input.baseUrl}/auth/session/refresh`,
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'x-crystal-csrf': proof },
          },
        );
        if (generation !== authorityGeneration) return;
        if (!response.ok) throw new AuthSessionUnavailableError();
        // Keep the editor mounted while rotating this same session's proof.
        await loadSession();
      } catch (error) {
        if (generation === authorityGeneration) clearAuthority(UNAUTHENTICATED);
        throw error;
      }
    })().finally(() => {
      if (refreshInFlight === pending) refreshInFlight = null;
    });
    refreshInFlight = pending;
    return pending;
  };

  const getCsrfToken = async (): Promise<string> => {
    while (refreshInFlight) await refreshInFlight;
    return requireCsrfToken();
  };

  return Object.freeze({
    getSnapshot: () => snapshot,
    getProviders: () => providers,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bootstrap() {
      if (snapshot.status === 'authenticated') return Promise.resolve();
      if (bootstrapInFlight) return bootstrapInFlight;
      publish(BOOTSTRAPPING);
      bootstrapInFlight = loadSession().finally(() => {
        bootstrapInFlight = null;
      });
      return bootstrapInFlight;
    },
    refresh,
    async signOut() {
      const proof = await getCsrfToken();
      clearAuthority(UNAUTHENTICATED);
      await fetchRequest(`${input.baseUrl}/auth/sign-out`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-crystal-csrf': proof },
      });
    },
    requireCsrfToken,
    getCsrfToken,
    async requireRealtimeProtocols() {
      return Object.freeze([
        'crystal-workspace-v1',
        await getCsrfToken(),
      ]) as readonly [string, string];
    },
    invalidate() {
      clearAuthority(UNAUTHENTICATED);
    },
  });
}

export const browserAuthSession = createBrowserAuthSession({
  baseUrl: env.VITE_API_URL,
});
