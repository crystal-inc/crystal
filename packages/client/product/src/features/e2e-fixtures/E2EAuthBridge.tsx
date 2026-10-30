import { useRef, useState, useSyncExternalStore } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath } from '@/navigation/routes';
import { useAuthServices } from '@/features/auth/core/authServices';
import {
  useAuthActions,
  type AuthActionResult,
} from '@/features/auth/mutations/useAuthActions';

type E2EAuthAction = 'sign-in' | 'refresh' | 'sign-out';

type E2EAuthRequest =
  | Readonly<{
      id: number;
      action: E2EAuthAction;
      state: 'running' | 'succeeded';
    }>
  | Readonly<{
      id: number;
      action: E2EAuthAction;
      state: 'failed';
      error: string;
    }>;

const OK: AuthActionResult = Object.freeze({ ok: true });

function parseCredentials(serialized: string): {
  email: string;
  password: string;
} {
  const value: unknown = JSON.parse(serialized);
  if (
    value === null ||
    typeof value !== 'object' ||
    typeof (value as Record<string, unknown>).email !== 'string' ||
    typeof (value as Record<string, unknown>).password !== 'string'
  ) {
    throw new Error('E2E account credentials must be { email, password }');
  }
  const { email, password } = value as { email: string; password: string };
  return { email, password };
}

/**
 * Lets the E2E harness sign the application in through the PRODUCT's own auth actions, for the
 * host whose session a test runner cannot establish from outside: the packaged native app keeps
 * its refresh token in the Keychain through its host, and only the product writes it there. A raw
 * `fetch` from the harness would get the tokens back in a response body and have nowhere to keep
 * them.
 *
 * It sits beside the auth boundary rather than behind it, because signing in is exactly what has
 * to happen while the boundary still draws the sign-in screen. Like the other E2E controls it is
 * only mounted in an E2E build (`VITE_E2E`), so nothing here exists in a shipped bundle.
 *
 * Every activation is a numbered request whose outcome lands in the status value, so the harness
 * waits for THIS request to settle instead of for a session that may already have been there.
 */
export function E2EAuthBridge() {
  const { route } = useNavigation();
  const { session } = useAuthServices();
  const actions = useAuthActions();
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const credentialsRef = useRef<HTMLInputElement>(null);
  const lastRequestId = useRef(0);
  const [request, setRequest] = useState<E2EAuthRequest | null>(null);

  const run = (
    action: E2EAuthAction,
    perform: () => Promise<AuthActionResult>,
  ): void => {
    const id = ++lastRequestId.current;
    const settle = (next: E2EAuthRequest): void => {
      // A newer request owns the status; a late answer to an older one is not news.
      if (lastRequestId.current === id) setRequest(next);
    };
    setRequest({ id, action, state: 'running' });
    void perform().then(
      (result) =>
        settle(
          result.ok
            ? { id, action, state: 'succeeded' }
            : { id, action, state: 'failed', error: result.error.kind },
        ),
      (error: unknown) =>
        settle({
          id,
          action,
          state: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }),
    );
  };

  const signIn = (): void => {
    const input = credentialsRef.current;
    if (!input) throw new Error('E2E account credentials are not mounted');
    const serialized = input.value;
    // The password is the run's throwaway account's, but it still should not sit in the document
    // for the rest of the run.
    input.value = '';
    run('sign-in', async () => actions.signIn(parseCredentials(serialized)));
  };

  // A refresh spends the refresh token the host kept and reads the session back with what the
  // server issued for it — so success says both that the host still holds the session and that
  // the server still honours it, through the same path the product takes on its own.
  const refresh = (): void =>
    run('refresh', async () => {
      await session.refresh();
      if (session.getSnapshot().status !== 'authenticated') {
        throw new Error('AUTH_SESSION_LOST');
      }
      return OK;
    });

  return (
    <>
      <input
        aria-label='E2E committed route'
        readOnly
        value={routeToPath(route)}
        className='sr-only'
      />
      <div
        aria-label='E2E auth controls'
        className='fixed bottom-0 left-1/2 z-[2147483647] flex opacity-[0.01]'
      >
        <button
          aria-label='Reset E2E auth transport'
          onClick={() =>
            window.dispatchEvent(
              new Event('crystal:e2e:reset-network-recording'),
            )
          }
        />
        <input
          ref={credentialsRef}
          type='text'
          aria-label='E2E account credentials'
          autoComplete='off'
          className='size-1 shrink-0'
          defaultValue=''
        />
        <button
          type='button'
          aria-label='Sign in E2E account'
          className='size-1 shrink-0 border-0 p-0'
          onClick={signIn}
        />
        <button
          type='button'
          aria-label='Refresh E2E session'
          className='size-1 shrink-0 border-0 p-0'
          onClick={refresh}
        />
        <button
          type='button'
          aria-label='Sign out E2E account'
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => run('sign-out', actions.signOut)}
        />
      </div>
      <input
        type='text'
        readOnly
        aria-label='E2E auth status'
        value={JSON.stringify({ session: snapshot.status, request })}
        className='sr-only'
      />
    </>
  );
}
