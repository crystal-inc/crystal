import { LoadingScreen } from '@/shared/app-shell/layouts/LoadingScreen';
import { UnavailableScreen } from '@/shared/app-shell/layouts/UnavailableScreen';
import { mayRecoverProductAccess } from './productAccessFailure';
import { useMemo, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { productAccessSchema, type ProductAccess } from '@repo/api-contracts';
import type { ProductAuthService } from '@/composition';
import { getClientHost } from '@/platform';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import { createProductAccessApi } from './productAccessApi';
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
    let latest: { access: ProductAccess; sessionId: string } | undefined;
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
        if (latest && BigInt(access.revision) < BigInt(latest.access.revision))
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
          latest.access.revision !== access.revision ||
          latest.access.edition !== access.edition ||
          latest.sessionId !== now.principal.sessionId
        )
          latest = { access, sessionId: now.principal.sessionId };
        transitions?.verified();
        setState({ access: latest.access });
      } catch (error) {
        if (!alive || ticket !== epoch || current.signal.aborted) return;
        const owner = auth.session.getSnapshot();
        // A transport outage cannot replace a still-verified runtime and abort its local work.
        if (
          latest &&
          owner.status === 'authenticated' &&
          owner.principal.userId === latest.access.userId &&
          owner.principal.sessionId === latest.sessionId &&
          owner.expiresAt > Date.now() &&
          mayRecoverProductAccess(error, 'verified-runtime')
        ) {
          setState({ access: latest.access });
          return;
        }
        // A denied or invalid proof cannot be resurrected by a later network failure.
        latest = undefined;
        setState({
          error:
            error instanceof Error
              ? error
              : new Error('Could not verify product access', { cause: error }),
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
      <UnavailableScreen
        title='Crystal could not verify product access.'
        onRetry={() => retry?.()}
      />
    );
    return unavailable ? unavailable(state.error, fallback) : fallback;
  }
  if (!state.access) return <LoadingScreen label='Opening Crystal…' />;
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
