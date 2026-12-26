import { env } from '@/env';
import {
  createAuthRequests,
  RefreshTemporarilyUnavailableError,
} from './authRequests';
import {
  AUTH_REFRESH_ATTEMPT_HEADER,
  WORKSPACE_SUBPROTOCOLS,
} from '@repo/api-contracts';
import {
  createCookieRefreshRecovery,
  keepRefreshAttempt,
  newRefreshAttempt,
  runBearerRefresh,
  readKeptRefresh,
} from './refreshRecovery';
import type { SessionCarrier } from '@/platform';
import {
  authFetchFor,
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
 * and never assumes one exists: an empty list is a configuration answer, not a bug to paper over.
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
      /** Epoch ms the access credential stops verifying: the server's number, never a guess. */
      expiresAt: number;
      /** Epoch ms after which a refresh should be scheduled. Also the server's number. */
      refreshAfter: number;
      providers: readonly BrowserAuthProvider[];
    }>
  | Readonly<{ status: 'unauthenticated' }>
  | Readonly<{ status: 'failed'; error: string }>;

/**
 * What an authenticated request carries, whichever carrier the host chose. A caller applies it
 * as given (`credentials` to `fetch`, `headers` onto the request) and never inspects it, so no
 * request site knows whether it is sending a cookie with a CSRF proof or a bearer token.
 */
export interface RequestAuthorization {
  /**
   * The credential presented: the CSRF proof or the access token. Compared, never parsed: it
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
   * to retry that request with ONCE, or `null` when there is none: the session has then already
   * published what it became, and the caller only reports the failure.
   *
   * A request that lost a race with rotation gets the current credential. Otherwise the carrier
   * decides: a cookie session is over; a bearer session refreshes first, once for every request
   * rejected meanwhile, because an access token that expired while the machine slept says
   * nothing about the refresh token, and N parallel refreshes would each spend the token the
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
   * carrier ignores the body, the cookie already landed in the jar, and reads the session; a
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
 * for anything the server did not shape exactly: a caller reports it rather than guessing.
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
 * `GET /auth/session`; the one read that decides who is signed in and when to refresh.
 */
function parseIssuedTokens(value: unknown): Readonly<{
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number;
}> {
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
    accessTokenExpiresAt: record.accessTokenExpiresAt,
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
  const carrier = input.sessionCarrier ?? (() => COOKIE_SESSION_CARRIER);
  const fetchRequest = input.fetch ?? authFetchFor(carrier);
  const cookieRecovery = createCookieRefreshRecovery(input.baseUrl);
  const listeners = new Set<() => void>();
  const authRequests = createAuthRequests(fetchRequest);
  let snapshot: BrowserAuthSnapshot = BOOTSTRAPPING;
  // The live credential. For a bearer carrier this is the ONLY place the access token exists.
  let authorization: RequestAuthorization | null = null;
  let providers: readonly BrowserAuthProvider[] = Object.freeze([]);
  let bootstrapInFlight: Promise<void> | null = null;
  let refreshInFlight: Promise<void> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let authorityGeneration = 0;
  let refreshFailure: RefreshTemporarilyUnavailableError | null = null;
  let refreshFailures = 0;
  let retryAt = 0;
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
    authRequests.cancel();
    cancelRefreshTimer();
    refreshInFlight = null;
    authorization = null;
    refreshFailure = null;
    refreshFailures = 0;
    retryAt = 0;
    publish(next);
  };

  /**
   * Reads who is signed in. A cookie session is read with the jar's cookie; a bearer session with
   * the access token it was just issued, which becomes the live credential only once the server
   * has confirmed it here.
   */
  const readSession = async (
    accessToken?: string,
    recoveredExpired = false,
  ): Promise<void> => {
    const generation = authorityGeneration;
    const kind = accessToken === undefined ? 'cookie' : 'bearer';
    const attemptId = kind === 'cookie' ? cookieRecovery.attempt() : null;
    const response = await authRequests.fetch(
      `${input.baseUrl}/auth/session`,
      accessToken === undefined
        ? {
            credentials: 'include',
            headers: { [AUTH_REFRESH_ATTEMPT_HEADER]: attemptId! },
          }
        : {
            credentials: 'omit',
            headers: bearerAuthorization(accessToken).headers,
          },
    );
    if (generation !== authorityGeneration) return;
    if (response.status === 401) {
      if (attemptId) cookieRecovery.complete(attemptId);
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
    const authenticated = parseSessionPayload(
      await authRequests.json(response),
      kind,
    );
    if (generation !== authorityGeneration) return;
    if (attemptId) cookieRecovery.complete(attemptId);
    if (kind === 'cookie' && authenticated.expiresAt <= Date.now()) {
      // Recovery returns original expiries. Its cookies are now kept; a new
      // bootstrap can rotate that replacement instead of replaying the old attempt.
      if (recoveredExpired)
        throw new Error('AUTH_REFRESH_ACCESS_EXPIRY_INVALID');
      return readSession(undefined, true);
    }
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
  };
  const loadSession = async (accessToken?: string): Promise<void> => {
    const generation = authorityGeneration;
    try {
      await (accessToken === undefined
        ? cookieRecovery.run(() =>
            generation === authorityGeneration
              ? readSession()
              : Promise.resolve(),
          )
        : readSession(accessToken));
    } catch (error) {
      if (generation !== authorityGeneration) return;
      if (
        error instanceof RefreshTemporarilyUnavailableError &&
        snapshot.status === 'authenticated'
      )
        throw error;
      clearAuthority(failed(error));
    }
  };

  /**
   * Keeps a freshly issued pair: the refresh token goes to the host BEFORE the access token is
   * used for anything. The server spends a refresh token on use and revokes the whole family when
   * a spent one comes back, so a rotation that is not kept would sign the user out at the next
   * launch: replaying the old token is exactly what a thief would do.
   */
  const keepIssued = async (
    bearer: Extract<SessionCarrier, { kind: 'bearer' }>,
    issued: unknown,
    mayPersist: () => boolean | Promise<boolean>,
    expected?: string,
  ): Promise<string | null> => {
    const tokens = parseIssuedTokens(issued);
    const write = bearerWriteInFlight.then(async () => {
      if (!(await mayPersist())) return null;
      if (expected === undefined)
        await bearer.saveRefreshToken(tokens.refreshToken);
      else if (
        !(await bearer.compareExchangeRefreshToken(
          expected,
          tokens.refreshToken,
        ))
      ) {
        // Another owner can have kept the same idempotent rotation response.
        const current = await bearer.loadRefreshToken();
        if (
          current === null ||
          readKeptRefresh(current).token !== tokens.refreshToken
        )
          return null;
      }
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
   * Spends the kept refresh token for a new pair. `null` when the server refused it (spent,
   * revoked or expired) in which case it is forgotten too: it can never work again, and
   * presenting it again would only look like theft to the server.
   */
  const exchangeKeptToken = async (
    bearer: Extract<SessionCarrier, { kind: 'bearer' }>,
  ): Promise<string | null> => {
    const generation = authorityGeneration;
    return runBearerRefresh(input.baseUrl, bearer, async () => {
      // A recovered result may contain an expired ACCESS credential. Keep its REFRESH
      // first, then start a new operation rather than extend the original response's lifetime.
      let expectedReplacement: string | null = null;
      for (let round = 0; round < 2; round++) {
        let pendingValue: string;
        let previous: ReturnType<typeof readKeptRefresh>;
        let attemptId: string;
        // Claim the operation at the durable host owner. A losing owner rereads
        // the winner's nonce instead of spending the token with a different one.
        while (true) {
          const kept = await bearer.loadRefreshToken();
          if (generation !== authorityGeneration || kept === null) return null;
          previous = readKeptRefresh(kept);
          if (round > 0 && previous.token !== expectedReplacement) return null;
          attemptId = previous.attemptId ?? newRefreshAttempt();
          pendingValue = keepRefreshAttempt(previous.token, attemptId);
          if (
            kept === pendingValue ||
            (await bearer.compareExchangeRefreshToken(kept, pendingValue))
          )
            break;
        }
        if (generation !== authorityGeneration) return null;
        const response = await authRequests.fetch(
          `${input.baseUrl}/auth/native/refresh`,
          {
            method: 'POST',
            credentials: 'omit',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ refreshToken: previous.token, attemptId }),
          },
        );
        if (response.status === 401) {
          await bearer.compareExchangeRefreshToken(pendingValue, null);
          return null;
        }
        if (!response.ok)
          throw new Error(`AUTH_SESSION_HTTP_${response.status}`);
        const issued = await authRequests.json(response);
        const accessToken = await keepIssued(
          bearer,
          issued,
          () => generation === authorityGeneration,
          pendingValue,
        );
        const tokens = parseIssuedTokens(issued);
        if (accessToken === null || tokens.accessTokenExpiresAt > Date.now())
          return accessToken;
        expectedReplacement = tokens.refreshToken;
      }
      throw new Error('AUTH_REFRESH_ACCESS_EXPIRY_INVALID');
    });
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
    if (refreshFailure) throw refreshFailure;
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
      const accessToken = await exchangeKeptToken(current);
      if (generation !== authorityGeneration) return;
      if (accessToken === null) throw new AuthSessionUnavailableError();
      return loadSession(accessToken);
    }
    return cookieRecovery.run(async () => {
      if (generation !== authorityGeneration) return;
      // A previous response may have changed HttpOnly cookies even if fetch failed.
      // Reconcile before presenting that attempt again or creating a new one.
      if (
        cookieRecovery.pending() ||
        (snapshot.status === 'authenticated' &&
          snapshot.expiresAt <= Date.now())
      ) {
        await readSession();
        if (
          generation !== authorityGeneration ||
          authorization?.credential !== proof.credential
        )
          return;
      }
      const attemptId = cookieRecovery.attempt();
      const response = await authRequests.fetch(
        `${input.baseUrl}/auth/session/refresh`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...proof.headers,
            [AUTH_REFRESH_ATTEMPT_HEADER]: attemptId,
          },
        },
      );
      if (generation !== authorityGeneration) return;
      if (response.status === 401) {
        cookieRecovery.complete(attemptId);
        throw new AuthSessionUnavailableError();
      }
      if (response.status === 403) {
        // Another tab may have rotated the shared cookie while this tab kept its
        // old CSRF proof. A fresh proof is recovery; an unchanged proof is refusal.
        await readSession();
        if (
          generation !== authorityGeneration ||
          authorization?.credential !== proof.credential
        )
          return;
      }
      if (!response.ok) throw new Error(`AUTH_SESSION_HTTP_${response.status}`);
      await readSession();
    });
  };

  const refresh = async (): Promise<void> => {
    if (refreshInFlight) return refreshInFlight;
    if (snapshot.status !== 'authenticated' || !authorization)
      throw new AuthSessionUnavailableError();
    const proof = authorization;
    const generation = authorityGeneration;
    cancelRefreshTimer();
    const pending = (async () => {
      try {
        await rotate(proof, generation);
        if (generation === authorityGeneration) {
          refreshFailure = null;
          refreshFailures = 0;
          retryAt = 0;
        }
      } catch (error) {
        if (generation !== authorityGeneration) return;
        // The desktop credential store can be briefly inaccessible while the session is still valid.
        const failure =
          carrier().kind === 'bearer' &&
          error !== null &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'credential-store-unavailable'
            ? new RefreshTemporarilyUnavailableError()
            : error;
        if (failure instanceof RefreshTemporarilyUnavailableError) {
          refreshFailure = failure;
          // One retry owner, bounded at 30s. Auth I/O cannot bypass this backoff.
          const delay = Math.min(
            30_000,
            1_000 * 2 ** Math.min(refreshFailures++, 5),
          );
          retryAt = Date.now() + delay;
          refreshTimer = setTimeout(() => {
            refreshTimer = null;
            void refresh().catch(() => undefined);
          }, delay);
        } else
          clearAuthority(
            failure instanceof AuthSessionUnavailableError
              ? UNAUTHENTICATED
              : failed(failure),
          );
        throw failure;
      }
    })().finally(() => {
      if (refreshInFlight === pending) refreshInFlight = null;
    });
    refreshInFlight = pending;
    return pending;
  };

  const getRequestAuthorization = async (): Promise<RequestAuthorization> => {
    while (refreshInFlight) await refreshInFlight;
    if (refreshFailure) {
      if (Date.now() < retryAt) throw refreshFailure;
      await refresh();
    }
    // Timers may pause while the app sleeps. Refresh before handing a caller
    // an overdue credential, through the same owner as the scheduled refresh.
    if (
      snapshot.status === 'authenticated' &&
      Date.now() >= snapshot.refreshAfter
    )
      await refresh();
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
    let current: RequestAuthorization;
    try {
      current = await getRequestAuthorization();
    } catch (error) {
      if (snapshot.status === 'authenticated') throw error;
      return null;
    }
    if (current.credential !== rejectedCredential) return current;
    if (carrier().kind === 'cookie') {
      clearAuthority(UNAUTHENTICATED);
      return null;
    }
    // `refresh` coalesces: every caller rejected meanwhile waits on the same exchange.
    try {
      await refresh();
    } catch (error) {
      if (snapshot.status === 'authenticated') throw error;
      return null;
    }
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
        const response = await fetchRequest(
          `${input.baseUrl}/auth/session?refresh=false`,
          {
            credentials: 'include',
            signal,
          },
        );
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
      return startOpening(openSession);
    },
    establish(issued: unknown) {
      return startOpening(() => adoptIssued(issued));
    },
    refresh,
    async signOut() {
      const current = carrier();
      const clearKeptToken = async (
        bearer: Extract<SessionCarrier, { kind: 'bearer' }>,
      ) => {
        const clearing = bearerWriteInFlight.then(() =>
          bearer.clearRefreshToken(),
        );
        bearerWriteInFlight = clearing.catch(() => {});
        await clearing;
      };
      let proof: RequestAuthorization;
      try {
        proof = await getRequestAuthorization();
      } catch (error) {
        if (current.kind !== 'bearer') throw error;
        clearAuthority(UNAUTHENTICATED);
        await clearKeptToken(current);
        return;
      }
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
        await clearKeptToken(current);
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
