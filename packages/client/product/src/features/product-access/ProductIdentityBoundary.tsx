import { LoadingScreen } from '@/shared/app-shell/layouts/LoadingScreen';
import { mayRecoverProductAccess } from './productAccessFailure';
import { LocalLibraryFailureView } from '@/features/local-library/LocalLibraryFailure';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import type { ProductAuthService } from '@/composition';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import {
  readRememberedLocalLibrary,
  type LocalLibraryIdentity,
} from '@/features/auth/localLibraryIdentity';
import { ProductAccessBoundary } from './ProductAccessBoundary';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from './ProductAccessProvider';

export function ProductIdentityBoundary({
  auth,
  children,
}: {
  auth: ProductAuthService;
  children: (context: ProductRuntimeContext) => ReactNode;
}) {
  const transitions = useOptionalAuthTransitions();
  const current = useSyncExternalStore(
    transitions?.subscribe ?? (() => () => {}),
    transitions?.getSnapshot ?? (() => undefined),
  );
  const host = getClientHost();
  const failed = (error: unknown, fallback: ReactNode) => {
    if (current?.error && transitions)
      return (
        <LocalLibraryFailureView
          error={current.error}
          retry={() => transitions.drain()}
          recover={() => transitions.exportRecovery()}
        />
      );
    if (current?.changing)
      return <LoadingScreen label='Finishing local changes…' />;
    if (
      !host.localLibraryIdentity ||
      current?.allowOffline === false ||
      !mayRecoverProductAccess(error, 'offline-library')
    )
      return fallback;
    const snapshot = auth.session.getSnapshot();
    const expected =
      snapshot.status === 'authenticated'
        ? snapshot.principal.userId
        : undefined;
    return (
      <OfflineLibrary
        key={expected ?? 'remembered'}
        expectedAccountId={expected}
        fallback={fallback}
      >
        {children}
      </OfflineLibrary>
    );
  };
  return (
    <AuthBoundary
      allowReauthentication={!!host.localLibraryIdentity}
      unavailable={failed}
    >
      {current?.error && transitions ? (
        <LocalLibraryFailureView
          error={current.error}
          retry={() => transitions.drain()}
          recover={() => transitions.exportRecovery()}
        />
      ) : current?.changing ? (
        <LoadingScreen label='Finishing local changes…' />
      ) : (
        <ProductAccessBoundary auth={auth} unavailable={failed}>
          {children}
        </ProductAccessBoundary>
      )}
    </AuthBoundary>
  );
}
function OfflineLibrary({
  expectedAccountId,
  fallback,
  children,
}: {
  expectedAccountId?: string;
  fallback: ReactNode;
  children: (context: ProductRuntimeContext) => ReactNode;
}) {
  const [identity, setIdentity] = useState<
    LocalLibraryIdentity | null | undefined
  >();
  const store = getClientHost().localLibraryIdentity!;
  useMountEffect(() => {
    const controller = new AbortController();
    void readRememberedLocalLibrary(
      store,
      controller.signal,
      expectedAccountId,
    ).then(
      (value) => {
        if (!controller.signal.aborted) setIdentity(value);
      },
      () => {
        if (!controller.signal.aborted) setIdentity(null);
      },
    );
    return () => controller.abort();
  });
  if (identity === undefined)
    return <LoadingScreen label='Opening local files…' />;
  if (identity === null) return fallback;
  const context: ProductRuntimeContext = {
    kind: 'local-library',
    accountId: identity.accountId,
    libraryId: identity.libraryId,
  };
  return (
    <ProductAccessProvider value={context}>
      {children(context)}
    </ProductAccessProvider>
  );
}
