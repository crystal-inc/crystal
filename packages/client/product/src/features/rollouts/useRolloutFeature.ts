import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { env } from '@/env';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';

export const rolloutFeatures = { codeMode: 'code-mode' } as const;
type RolloutFeature = (typeof rolloutFeatures)[keyof typeof rolloutFeatures];

const noSession = () => null;
const noSubscribe = () => () => {};
const refreshMs = 60_000;

function useAccountRollouts() {
  const session = useOptionalAuthServices()?.session;
  const identity = useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    session?.getSnapshot ?? noSession,
  );
  const principal =
    identity?.status === 'authenticated' ? identity.principal : null;
  return useQuery({
    queryKey: ['rollouts', principal?.userId, principal?.sessionId],
    enabled: !import.meta.env.DEV && !!principal,
    staleTime: refreshMs,
    refetchInterval: refreshMs,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async ({ signal }): Promise<ReadonlySet<string>> => {
      if (!session || !principal) return new Set();
      const assertCurrent = () => {
        const current = session.getSnapshot();
        if (
          current.status !== 'authenticated' ||
          current.principal.userId !== principal.userId ||
          current.principal.sessionId !== principal.sessionId
        )
          throw new Error('Rollout account changed.');
      };
      const response = await createAuthorizedFetch(session, {
        beforeSend: assertCurrent,
      })(new URL('/auth/rollouts', env.VITE_API_URL), {
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      });
      if (!response.ok) throw new Error('Rollouts are unavailable.');
      const flags: unknown = await response.json();
      assertCurrent();
      signal.throwIfAborted();
      if (
        !Array.isArray(flags) ||
        !flags.every((flag) => typeof flag === 'string')
      )
        throw new Error('Invalid rollout flags.');
      return new Set(flags);
    },
  });
}

export function useRolloutFeature(feature: RolloutFeature): boolean {
  const query = useAccountRollouts();
  return import.meta.env.DEV || (query.isSuccess && query.data.has(feature));
}
