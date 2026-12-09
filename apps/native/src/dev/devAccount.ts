import { WORKSPACE_SUBPROTOCOLS } from '@repo/api-contracts';
import type {
  ProductAuthService,
  ProductComposition,
} from '@repo/product/composition';
import type { ClientHost } from '@repo/product/platform';
import { createNativeServices } from '../productComposition';

/**
 * `pnpm native:dev`: the app opens already signed in to one fixed account, with no server.
 *
 * Everything this mode fakes lives in this file. `main.tsx` imports it only in a Vite
 * development build started with `VITE_DEV_ACCOUNT=true`, so a release bundle never contains
 * it (`assert-production-dev-boundaries` checks for the marker below). The native side accepts
 * the account's bearer only when built with the `dev-account` Cargo feature
 * (`src-tauri/src/local_library/dev_account.rs`), which only this mode enables.
 *
 * Nothing in this mode touches the Keychain, so the app needs no Apple signing identity: the
 * session lives here and no library is remembered between runs.
 *
 * The account has the Free edition: the editor, local files, the on-device agent and plugins
 * work; sign-in and everything served by Crystal's servers (Pro, teams, sharing) do not.
 */
export const DEV_ACCOUNT = {
  userId: 'dev-account',
  sessionId: 'dev-account-session',
  email: 'dev@crystal.local',
  edition: 'free',
} as const;

/** Also the marker `assert-production-dev-boundaries` refuses in release bundles. */
const BEARER_PREFIX = 'crystal-dev-account:';
const credential = `${BEARER_PREFIX}${DEV_ACCOUNT.userId}`;

const snapshot = {
  status: 'authenticated',
  principal: {
    userId: DEV_ACCOUNT.userId,
    sessionId: DEV_ACCOUNT.sessionId,
    email: DEV_ACCOUNT.email,
    roles: ['user'],
  },
  // A session that never expires, so nothing schedules a refresh.
  expiresAt: Number.MAX_SAFE_INTEGER,
  refreshAfter: Number.MAX_SAFE_INTEGER,
  providers: [],
} as const;

const authorization = {
  credential,
  credentials: 'omit',
  headers: { Authorization: `Bearer ${credential}` },
} as const;

const session: ProductAuthService['session'] = {
  getSnapshot: () => snapshot,
  getProviders: () => [],
  subscribe: () => () => undefined,
  hasVerifiedCookieSession: async () => false,
  bootstrap: async () => undefined,
  refresh: async () => undefined,
  establish: async () => undefined,
  // There is no other account to switch to; signing out would only lock the app.
  signOut: async () => undefined,
  getRequestAuthorization: async () => authorization,
  requireRequestAuthorization: () => authorization,
  reauthorize: async () => null,
  requireRealtimeProtocols: async () =>
    [WORKSPACE_SUBPROTOCOLS.bearer.current, credential] as const,
  reauthorizeRealtimeProtocols: async () => null,
  invalidate: () => undefined,
};

/** The native composition, signed in to {@link DEV_ACCOUNT} instead of a server account. */
export function withDevAccount(
  composition: ProductComposition,
): ProductComposition {
  return {
    ...composition,
    auth: {
      ...composition.auth,
      session,
      access: {
        read: async () => ({
          schemaVersion: 1,
          userId: DEV_ACCOUNT.userId,
          edition: DEV_ACCOUNT.edition,
          revision: '1',
        }),
      },
    },
    // The services check every request against the session they were given.
    createServices: createNativeServices(session),
  };
}

/**
 * The host without the Keychain. The remembered library is only a hint (the account's primary
 * library opens without it) and every reader treats the store as optional, so it is left out.
 */
export function adaptHost(host: ClientHost) {
  host.localLibraryIdentity = undefined;
}
