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

function mayUseLocal(error: unknown): boolean {
  if (typeof error === 'string') {
    const status = /HTTP_(\d+)/.exec(error)?.[1];
    return (
      status === undefined ||
      Number(status) >= 500 ||
      status === '408' ||
      status === '429'
    );
  }
  if (typeof error !== 'object' || error === null) return false;
  if ('code' in error) return error.code === 'LOCAL_VERIFICATION_UNAVAILABLE';
  if ('status' in error && typeof error.status === 'number')
    return error.status >= 500 || error.status === 408 || error.status === 429;
  if ('cause' in error && error.cause !== undefined)
    return mayUseLocal(error.cause);
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      /network|fetch|offline|unavailable|verify product access/i.test(
        error.message,
      ))
  );
}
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
    if (current?.changing) return <p role='status'>Finishing local changes…</p>;
    if (
      !host.localLibraryIdentity ||
      current?.allowOffline === false ||
      !mayUseLocal(error)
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
        <p role='status'>Finishing local changes…</p>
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
  if (identity === undefined) return <p role='status'>Opening local files…</p>;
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
