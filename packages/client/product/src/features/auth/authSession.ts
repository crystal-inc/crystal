import { env } from '@/env';
import { WORKSPACE_SUBPROTOCOLS } from '@repo/api-contracts';
import type { SessionCarrier } from '@/platform';
import {
  COOKIE_SESSION_CARRIER,
  hostSessionCarrier,
  type ResolveSessionCarrier,
} from './sessionCarrier';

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

/**
 * What an authenticated request carries, whichever carrier the host chose. A caller applies it
 * as given — `credentials` to `fetch`, `headers` onto the request — and never inspects it, so no
 * request site knows whether it is sending a cookie with a CSRF proof or a bearer token.
 */
export interface RequestAuthorization {
  /**
   * The credential presented: the CSRF proof or the access token. Compared, never parsed — it
   * changes exactly when the session rotates, which is how a caller tells a request that lost a
   * race with rotation from a session that is gone.
   */
  readonly credential: string;
  readonly credentials: RequestCredentials;
  readonly headers: Readonly<Record<string, string>>;
}

export interface RpcSessionAuthority {
  /** Wait for any credential rotation before preparing a request. */
  getRequestAuthorization(): Promise<RequestAuthorization>;
  /**
   * The server answered 401 to a request that carried `rejected`. Resolves to the authorization
   * to retry that request with ONCE, or `null` when there is none — the session has then already
   * published what it became, and the caller only reports the failure.
   *
   * A request that lost a race with rotation gets the current credential. Otherwise the carrier
   * decides: a cookie session is over; a bearer session refreshes first, once for every request
   * rejected meanwhile, because an access token that expired while the machine slept says
   * nothing about the refresh token — and N parallel refreshes would each spend the token the
   * previous one was handed, which the server treats as theft and answers by revoking the family.
   */
  reauthorize(
    rejected: RequestAuthorization,
  ): Promise<RequestAuthorization | null>;
  invalidate(): void;
}

export interface BrowserAuthSession extends RpcSessionAuthority {
  requireRequestAuthorization(): RequestAuthorization;
  getSnapshot(): BrowserAuthSnapshot;
  /** The providers the server last published, or an empty list when it published none. */
  getProviders(): readonly BrowserAuthProvider[];
  subscribe(listener: () => void): () => void;
  bootstrap(): Promise<void>;
  /** Passive current-cookie proof; it establishes neither provider attribution nor a new identity. */
  hasVerifiedCookieSession(signal: AbortSignal): Promise<boolean>;
  /**
   * Opens the session a sign-in or confirmation just issued, given that response's body. A cookie
   * carrier ignores the body — the cookie already landed in the jar — and reads the session; a
   * bearer carrier keeps the issued pair first. Either way the session is then read through
   * `GET /auth/session`, the one path that decides who is signed in.
   */
  establish(issued: unknown): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  requireRealtimeProtocols(): Promise<readonly [string, string]>;
  /**
   * The server closed a socket opened with `rejected` as unauthenticated. The same decision as
   * `reauthorize`, for the socket's credential: resolves to the protocols to reconnect with, or
   * `null` when the session has already published what it became. One refresh serves a socket and
   * every request the same expiry rejected.
   */
  reauthorizeRealtimeProtocols(
    rejected: readonly string[],
  ): Promise<readonly [string, string] | null>;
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

const PRINCIPAL_KEYS = ['userId', 'sessionId', 'email', 'roles'] as const;

function parsePrincipal(value: unknown): BrowserAuthPrincipal {
  if (!value || typeof value !== 'object') {
    throw new Error('AUTH_SESSION_PRINCIPAL_INVALID');
  }
  const fields = value as Record<string, unknown>;
  if (
    !hasExactKeys(fields, PRINCIPAL_KEYS) ||
    !nonEmptyString(fields.userId) ||
    !nonEmptyString(fields.sessionId) ||
    !nonEmptyString(fields.email) ||
    !Array.isArray(fields.roles) ||
    fields.roles.length === 0 ||
    !fields.roles.every(
      (role): role is BrowserAuthRole =>
        typeof role === 'string' && ROLE.has(role as BrowserAuthRole),
    )
  ) {
    throw new Error('AUTH_SESSION_PRINCIPAL_INVALID');
  }
  return Object.freeze({
    userId: fields.userId,
    sessionId: fields.sessionId,
    email: fields.email,
    roles: Object.freeze([...fields.roles]),
  });
}

/**
 * `GET /auth/session`. The cookie carrier's answer additionally holds the CSRF proof; the bearer
 * carrier's never does, because a credential the client attaches on purpose has nothing for a
 * proof to defend. Each carrier accepts exactly its own shape.
 */
function parseSessionPayload(
  value: unknown,
  carrier: SessionCarrier['kind'],
): Readonly<{
  principal: BrowserAuthPrincipal;
  csrfToken: string | null;
  expiresAt: number;
  refreshAfter: number;
  providers: readonly BrowserAuthProvider[];
}> {
  if (!value || typeof value !== 'object') {
    throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
  }
  const record = value as Record<string, unknown>;
  const keys = ['principal', 'expiresAt', 'refreshAfter', 'providers'];
  if (carrier === 'cookie') keys.push('csrfToken');
  if (!hasExactKeys(record, keys)) {
    throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
  }
  const principal = parsePrincipal(record.principal);
  if (
    (carrier === 'cookie' && !nonEmptyString(record.csrfToken)) ||
    !epochMs(record.expiresAt) ||
    !epochMs(record.refreshAfter)
  ) {
    throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
  }
  return Object.freeze({
    principal,
    csrfToken: carrier === 'cookie' ? (record.csrfToken as string) : null,
    expiresAt: record.expiresAt,
    refreshAfter: record.refreshAfter,
    providers: parseProviders(record.providers),
  });
}

/**
 * The token pair a native-origin sign-in, confirmation or refresh answers with. Only the two
 * tokens are kept: the principal and expiries arrive again, as the server's own numbers, from
 * `GET /auth/session` — the one read that decides who is signed in and when to refresh.
 */
function parseIssuedTokens(
  value: unknown,
): Readonly<{ accessToken: string; refreshToken: string }> {
  if (!value || typeof value !== 'object') {
    throw new Error('AUTH_SESSION_TOKENS_INVALID');
  }
  const record = value as Record<string, unknown>;
  if (
    !hasExactKeys(record, [
      'accessToken',
      'accessTokenExpiresAt',
      'refreshToken',
      'refreshTokenExpiresAt',
      'principal',
    ]) ||
    !nonEmptyString(record.accessToken) ||
    !nonEmptyString(record.refreshToken) ||
    !epochMs(record.accessTokenExpiresAt) ||
    !epochMs(record.refreshTokenExpiresAt)
  ) {
    throw new Error('AUTH_SESSION_TOKENS_INVALID');
  }
  parsePrincipal(record.principal);
  return Object.freeze({
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
  });
}

function cookieAuthorization(csrfToken: string): RequestAuthorization {
  return Object.freeze({
    credential: csrfToken,
    credentials: 'include',
    headers: Object.freeze({ 'x-crystal-csrf': csrfToken }),
  });
}

function bearerAuthorization(accessToken: string): RequestAuthorization {
  return Object.freeze({
    credential: accessToken,
    credentials: 'omit',
    headers: Object.freeze({ authorization: `Bearer ${accessToken}` }),
  });
}

function failed(error: unknown): BrowserAuthSnapshot {
  return Object.freeze({
    status: 'failed',
    error: error instanceof Error ? error.message : 'AUTH_SESSION_FAILED',
  });
}

export function createBrowserAuthSession(
  input: Readonly<{
    baseUrl: string;
    fetch?: BrowserFetch;
    /** Defaults to the cookie carrier: a session built without a host is a browser session. */
    sessionCarrier?: ResolveSessionCarrier | undefined;
  }>,
): BrowserAuthSession {
  const fetchRequest = input.fetch ?? globalThis.fetch;
  const carrier = input.sessionCarrier ?? (() => COOKIE_SESSION_CARRIER);
  const listeners = new Set<() => void>();
  let snapshot: BrowserAuthSnapshot = BOOTSTRAPPING;
  // The live credential. For a bearer carrier this is the ONLY place the access token exists.
  let authorization: RequestAuthorization | null = null;
  let providers: readonly BrowserAuthProvider[] = Object.freeze([]);
  let bootstrapInFlight: Promise<void> | null = null;
  let refreshInFlight: Promise<void> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let authorityGeneration = 0;
  let bearerWriteInFlight: Promise<void> = Promise.resolve();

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
    // Retiring authority does not cancel an exchange: the server may already have
    // spent its token. Keep its owner until persistence finishes, even if it can
    // no longer publish authority, so a reopening cannot replay that token.
    authorization = null;
    publish(next);
  };

  /**
   * Reads who is signed in. A cookie session is read with the jar's cookie; a bearer session with
   * the access token it was just issued, which becomes the live credential only once the server
   * has confirmed it here.
   */
  const loadSession = async (accessToken?: string): Promise<void> => {
    const generation = authorityGeneration;
    const kind = accessToken === undefined ? 'cookie' : 'bearer';
    try {
      const response = await fetchRequest(
        `${input.baseUrl}/auth/session`,
        accessToken === undefined
          ? { credentials: 'include' }
          : {
              credentials: 'omit',
              headers: bearerAuthorization(accessToken).headers,
            },
      );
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
      const authenticated = parseSessionPayload(await response.json(), kind);
      if (generation !== authorityGeneration) return;
      authorization =
        accessToken === undefined
          ? cookieAuthorization(authenticated.csrfToken!)
          : bearerAuthorization(accessToken);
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
      clearAuthority(failed(error));
    }
  };

  /**
   * Keeps a freshly issued pair: the refresh token goes to the host BEFORE the access token is
   * used for anything. The server spends a refresh token on use and revokes the whole family when
   * a spent one comes back, so a rotation that is not kept would sign the user out at the next
   * launch — replaying the old token is exactly what a thief would do.
   */
  const keepIssued = async (
    bearer: Extract<SessionCarrier, { kind: 'bearer' }>,
    issued: unknown,
    mayPersist: () => boolean | Promise<boolean>,
  ): Promise<string | null> => {
    const tokens = parseIssuedTokens(issued);
    const write = bearerWriteInFlight.then(async () => {
      if (!(await mayPersist())) return null;
      await bearer.saveRefreshToken(tokens.refreshToken);
      return tokens.accessToken;
    });
    // A failed previous host write cannot poison a later owned establishment.
    bearerWriteInFlight = write.then(
      () => undefined,
      () => undefined,
    );
    return write;
  };

  /**
   * Spends the kept refresh token for a new pair. `null` when the server refused it — spent,
   * revoked or expired — in which case it is forgotten too: it can never work again, and
   * presenting it again would only look like theft to the server.
   */
  const exchangeKeptToken = async (
    bearer: Extract<SessionCarrier, { kind: 'bearer' }>,
  ): Promise<string | null> => {
    if (bearer.refreshAccessToken) {
      const accessToken = await bearer.refreshAccessToken();
      if (accessToken !== null && !nonEmptyString(accessToken))
        throw new Error('AUTH_SESSION_TOKENS_INVALID');
      return accessToken;
    }
    const refreshToken = await bearer.loadRefreshToken();
    if (refreshToken === null) return null;
    const response = await fetchRequest(
      `${input.baseUrl}/auth/native/refresh`,
      {
        method: 'POST',
        credentials: 'omit',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      },
    );
    if (response.status === 401) {
      const clear = bearerWriteInFlight.then(async () => {
        if ((await bearer.loadRefreshToken()) === refreshToken)
          await bearer.clearRefreshToken();
      });
      bearerWriteInFlight = clear.then(
        () => undefined,
        () => undefined,
      );
      await clear;
      return null;
    }
    if (!response.ok) throw new Error(`AUTH_SESSION_HTTP_${response.status}`);
    return keepIssued(
      bearer,
      await response.json(),
      async () => (await bearer.loadRefreshToken()) === refreshToken,
    );
  };

  /** A cold start: resume from the cookie jar, or from the token the host kept. */
  const openSession = async (): Promise<void> => {
    const current = carrier();
    if (current.kind === 'cookie') return loadSession();
    const generation = authorityGeneration;
    try {
      const accessToken = await exchangeKeptToken(current);
      if (generation !== authorityGeneration) return;
      if (accessToken === null) {
        clearAuthority(UNAUTHENTICATED);
        return;
      }
      await loadSession(accessToken);
    } catch (error) {
      if (generation === authorityGeneration) clearAuthority(failed(error));
    }
  };

  /** The session a sign-in or confirmation just issued. */
  const adoptIssued = async (issued: unknown): Promise<void> => {
    const current = carrier();
    if (current.kind === 'cookie') return loadSession();
    const generation = authorityGeneration;
    try {
      const accessToken = await keepIssued(
        current,
        issued,
        () => generation === authorityGeneration,
      );
      if (generation !== authorityGeneration || accessToken === null) return;
      await loadSession(accessToken);
    } catch (error) {
      if (generation === authorityGeneration) clearAuthority(failed(error));
    }
  };

  const requireRequestAuthorization = (): RequestAuthorization => {
    if (snapshot.status !== 'authenticated' || authorization === null) {
      throw new AuthSessionUnavailableError();
    }
    return authorization;
  };

  const rotate = async (
    proof: RequestAuthorization,
    generation: number,
  ): Promise<void> => {
    const current = carrier();
    if (current.kind === 'bearer') {
      let accessToken: string | null;
      try {
        // Kept even when the session was dropped meanwhile: the old token is spent either way.
        accessToken = await exchangeKeptToken(current);
      } catch (error) {
        // The server never judged the token (offline, 5xx): it stays kept, so the session can
        // resume once the server is reachable, and the failure is reported as one.
        if (generation === authorityGeneration) clearAuthority(failed(error));
        throw error;
      }
      if (generation !== authorityGeneration) return;
      // Refused: `exchangeKeptToken` has already forgotten it.
      if (accessToken === null) throw new AuthSessionUnavailableError();
      // Keep the editor mounted while rotating this same session's credential.
      return loadSession(accessToken);
    }
    const response = await fetchRequest(
      `${input.baseUrl}/auth/session/refresh`,
      {
        method: 'POST',
        credentials: 'include',
        headers: proof.headers,
      },
    );
    if (generation !== authorityGeneration) return;
    if (!response.ok) throw new AuthSessionUnavailableError();
    // Keep the editor mounted while rotating this same session's proof.
    return loadSession();
  };

  const refresh = async (): Promise<void> => {
    if (refreshInFlight) return refreshInFlight;
    const proof = requireRequestAuthorization();
    const generation = authorityGeneration;
    cancelRefreshTimer();
    const pending = (async () => {
      try {
        await rotate(proof, generation);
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

  const getRequestAuthorization = async (): Promise<RequestAuthorization> => {
    while (refreshInFlight) await refreshInFlight;
    return requireRequestAuthorization();
  };

  /**
   * The one decision after the server rejected `rejectedCredential`, whether a request or a socket
   * carried it. A credential that lost a race with rotation is answered with the current one.
   * Otherwise the carrier decides: a cookie session is over; a bearer session refreshes first,
   * once for everything rejected meanwhile, because an access token that expired while the
   * machine slept says nothing about the refresh token.
   */
  const reauthorizeCredential = async (
    rejectedCredential: string,
  ): Promise<RequestAuthorization | null> => {
    const current = await getRequestAuthorization().catch(() => null);
    if (current === null) return null;
    if (current.credential !== rejectedCredential) return current;
    if (carrier().kind === 'cookie') {
      clearAuthority(UNAUTHENTICATED);
      return null;
    }
    // `refresh` coalesces: every caller rejected meanwhile waits on the same exchange.
    await refresh().catch(() => undefined);
    return snapshot.status === 'authenticated' ? authorization : null;
  };

  /** The realtime subprotocol pair: the carrier's protocol name, then the credential. */
  const realtimeProtocols = (
    current: RequestAuthorization,
  ): readonly [string, string] =>
    Object.freeze([
      WORKSPACE_SUBPROTOCOLS[carrier().kind].current,
      current.credential,
    ]) as readonly [string, string];

  const startOpening = (open: () => Promise<void>): Promise<void> => {
    // A new opening owns a new authority generation; superseded responses cannot publish.
    clearAuthority(BOOTSTRAPPING);
    const pending = open().finally(() => {
      if (bootstrapInFlight === pending) bootstrapInFlight = null;
    });
    bootstrapInFlight = pending;
    return pending;
  };

  return Object.freeze({
    getSnapshot: () => snapshot,
    getProviders: () => providers,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async hasVerifiedCookieSession(signal: AbortSignal): Promise<boolean> {
      if (signal.aborted || carrier().kind !== 'cookie') return false;
      const generation = authorityGeneration;
      try {
        const response = await fetchRequest(`${input.baseUrl}/auth/session`, {
          credentials: 'include',
          signal,
        });
        if (
          !response.ok ||
          signal.aborted ||
          generation !== authorityGeneration
        )
          return false;
        const verified = parseSessionPayload(await response.json(), 'cookie');
        return (
          !signal.aborted &&
          generation === authorityGeneration &&
          verified.expiresAt > Date.now()
        );
      } catch {
        return false;
      }
    },
    bootstrap() {
      if (snapshot.status === 'authenticated') return Promise.resolve();
      if (bootstrapInFlight) return bootstrapInFlight;
      return startOpening(async () => {
        const generation = authorityGeneration;
        if (refreshInFlight) await refreshInFlight.catch(() => undefined);
        if (generation === authorityGeneration) await openSession();
      });
    },
    establish(issued: unknown) {
      return startOpening(() => adoptIssued(issued));
    },
    refresh,
    async signOut() {
      const proof = await getRequestAuthorization();
      const current = carrier();
      clearAuthority(UNAUTHENTICATED);
      if (current.kind === 'cookie') {
        await fetchRequest(`${input.baseUrl}/auth/sign-out`, {
          method: 'POST',
          credentials: 'include',
          headers: proof.headers,
        });
        return;
      }
      try {
        const response = await fetchRequest(
          `${input.baseUrl}/auth/native/sign-out`,
          { method: 'POST', credentials: 'omit', headers: proof.headers },
        );
        if (!response.ok)
          throw new Error(`AUTH_SIGN_OUT_HTTP_${response.status}`);
      } finally {
        // Forgotten whether or not the server heard: this device no longer speaks for the
        // account either way, and a kept token would quietly sign it back in at next launch.
        await current.clearRefreshToken();
      }
    },
    requireRequestAuthorization,
    getRequestAuthorization,
    async requireRealtimeProtocols() {
      return realtimeProtocols(await getRequestAuthorization());
    },
    reauthorize: (rejected: RequestAuthorization) =>
      reauthorizeCredential(rejected.credential),
    async reauthorizeRealtimeProtocols(rejected: readonly string[]) {
      // The credential is the pair's second member (see `realtimeProtocols`).
      const next = await reauthorizeCredential(rejected[1] ?? '');
      return next === null ? null : realtimeProtocols(next);
    },
    invalidate() {
      clearAuthority(UNAUTHENTICATED);
    },
  });
}

export const browserAuthSession = createBrowserAuthSession({
  baseUrl: env.VITE_API_URL,
  sessionCarrier: hostSessionCarrier,
});
