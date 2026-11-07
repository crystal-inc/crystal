import { use } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { createGithubRepositoryQueries } from './githubRepositoryQueries';

/** Warm the same account-scoped queries the picker reads when it opens. */
export function useGithubRepositoryPrefetch() {
  const client = use(QueryClientContext);
  const session = useOptionalAuthServices()?.session;

  useMountEffect(() => {
    const host = getClientHost().localAi?.repositories;
    const snapshot = session?.getSnapshot();
    if (!client || !host || !session || snapshot?.status !== 'authenticated')
      return;

    const { userId, sessionId } = snapshot.principal;
    const lifetime = new AbortController();
    const stop = session.subscribe(() => {
      const latest = session.getSnapshot();
      if (
        latest.status !== 'authenticated' ||
        latest.principal.userId !== userId ||
        latest.principal.sessionId !== sessionId
      )
        lifetime.abort();
    });
    const reads = createGithubRepositoryQueries(client, host, [
      userId,
      sessionId,
    ]);
    void reads
      .status(lifetime.signal)
      .then(({ account }) =>
        account ? reads.repositories(account.id, lifetime.signal) : undefined,
      )
      .catch(() => {
        // The picker retries a failed background read and owns error display.
      });
    return () => {
      lifetime.abort();
      stop();
    };
  });
}
