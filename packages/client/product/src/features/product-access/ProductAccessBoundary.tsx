import { useMemo, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { productAccessSchema, type ProductAccess } from '@repo/api-contracts';
import type { ProductAuthService } from '@/composition';
import { getClientHost } from '@/platform';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import { createProductAccessApi } from './productAccessApi';
import { isTransientProductAccessFailure } from './productAccessFailure';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from './ProductAccessProvider';
/** Account-owned access acquisition; no product service exists before this proof. */
export function ProductAccessBoundary({
  auth,
  children,
  unavailable,
}: {
  auth: ProductAuthService;
  unavailable?: (error: Error, fallback: ReactNode) => ReactNode;
  children: (context: ProductRuntimeContext) => ReactNode;
}) {
  const transitions = useOptionalAuthTransitions();
  const [state, setState] = useState<{ access?: ProductAccess; error?: Error }>(
    {},
  );
  const api = useMemo(
    () => auth.access ?? createProductAccessApi(auth.session),
    [auth],
  );
  const [retry, setRetry] = useState<(() => void) | null>(null);
  useMountEffect(() => {
    let alive = true,
      epoch = 0,
      controller: AbortController | undefined;
    let latest: ProductAccess | undefined;
    const refresh = async () => {
      const ticket = ++epoch;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const principal = auth.session.getSnapshot();
        if (principal.status !== 'authenticated')
          throw new Error('Product account is unavailable');
        const access = productAccessSchema.parse(
          await api.read(current.signal),
        );
        const owns = () => alive && ticket === epoch && !current.signal.aborted;
        if (!owns()) return;
        if (access.userId !== principal.principal.userId)
          throw new Error('Product access belongs to another account');
        if (latest && BigInt(access.revision) < BigInt(latest.revision))
          throw new Error('Product access revision went backwards');
        const local = getClientHost().localLibrary;
        if (local) {
          await transitions?.drain();
          if (!owns()) return;
          const authorization = await auth.session.getRequestAuthorization();
          if (!owns()) return;
          await local.verifyAccount({
            accountId: access.userId,
            authorization: authorization.headers,
            epoch: crypto.randomUUID(),
          });
        }
        if (!owns()) return;
        const now = auth.session.getSnapshot();
        if (
          now.status !== 'authenticated' ||
          now.principal.userId !== access.userId ||
          now.principal.sessionId !== principal.principal.sessionId
        )
          throw new Error('Product account changed');
        if (
          !latest ||
          latest.revision !== access.revision ||
          latest.edition !== access.edition
        )
          latest = access;
        transitions?.verified();
        setState({ access: latest });
      } catch (error) {
        if (!alive || ticket !== epoch || current.signal.aborted) return;
        // A periodic re-check that fails transiently (a server error, the
        // network) keeps the access already verified: replacing it would
        // unmount every product service and reopen the workspace, and the
        // next check runs on the interval, on focus or when back online.
        if (
          latest &&
          auth.session.getSnapshot().status === 'authenticated' &&
          isTransientProductAccessFailure(error)
        )
          return;
        setState({
            error:
              error instanceof Error
                ? error
                : new Error('Could not verify product access', {
                    cause: error,
                  }),
          });
      }
    };
    const changed = () => void refresh();
    setRetry(() => changed);
    changed();
    const refreshTimer = setInterval(changed, 30_000);
    window.addEventListener('focus', changed);
    window.addEventListener('online', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      alive = false;
      epoch++;
      controller?.abort();
      clearInterval(refreshTimer);
      window.removeEventListener('focus', changed);
      window.removeEventListener('online', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  });
  if (state.error) {
    const fallback = (
      <main>
        <p role='alert'>Crystal could not verify product access.</p>
        <button onClick={() => retry?.()}>Try again</button>
      </main>
    );
    return unavailable ? unavailable(state.error, fallback) : fallback;
  }
  if (!state.access)
    return (
      <main>
        <p role='status'>Opening Crystal…</p>
      </main>
    );
  const context: ProductRuntimeContext = {
    kind: 'online',
    access: state.access,
  };
  return (
    <ProductAccessProvider value={context}>
      {children(context)}
    </ProductAccessProvider>
  );
}
