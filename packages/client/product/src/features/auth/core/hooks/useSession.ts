import { useMemo, useSyncExternalStore } from 'react';
import type {
  BrowserAuthPrincipal,
  BrowserAuthProvider,
  BrowserAuthSnapshot,
} from '../../authSession';
import { useAuthServices } from '../authServices';

export type SessionState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{
      status: 'authenticated';
      principal: BrowserAuthPrincipal;
      providers: readonly BrowserAuthProvider[];
    }>
  | Readonly<{ status: 'anonymous' }>
  | Readonly<{ status: 'unavailable'; error: string }>;

const LOADING: SessionState = Object.freeze({ status: 'loading' });
const ANONYMOUS: SessionState = Object.freeze({ status: 'anonymous' });

function toSessionState(snapshot: BrowserAuthSnapshot): SessionState {
  switch (snapshot.status) {
    case 'bootstrapping':
      return LOADING;
    case 'authenticated':
      return Object.freeze({
        status: 'authenticated',
        principal: snapshot.principal,
        providers: snapshot.providers,
      });
    case 'unauthenticated':
      return ANONYMOUS;
    case 'failed':
      return Object.freeze({ status: 'unavailable', error: snapshot.error });
  }
}

/**
 * The ONE place a component learns who is signed in — a thin reading of the session the
 * composition supplied, with no state of its own.
 *
 * `anonymous` and `unavailable` stay separate on purpose: `unavailable` means the session could
 * not be ASKED (the server was down, the answer was malformed), not that nobody is signed in.
 * Treating it as signed out would put a signed-in person in front of a sign-in form they cannot
 * use either, and an outage would read to them as a lost account.
 */
export function useSession(): SessionState {
  const { session } = useAuthServices();
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  // The session publishes a new frozen snapshot per change, so keying on it keeps the mapped
  // state referentially stable between renders that saw no change.
  return useMemo(() => toSessionState(snapshot), [snapshot]);
}
