import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { ProviderPreparationProgress } from '@/platform';

/** Prepares one native provider or ACP agent: the caller passes the host's matching `prepare*`. */
export function useProviderPreparation<Id extends string>(
  prepare: (
    id: Id,
    onProgress: (progress: ProviderPreparationProgress) => void,
  ) => Promise<void>,
  id: Id,
  name: string,
  onPrepared?: () => void,
) {
  const [progress, setProgress] = useState<
    ProviderPreparationProgress | { phase: 'starting' } | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);
  useMountEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  });

  const start = (): Promise<boolean> => {
    if (pending.current) return pending.current;
    if (progress?.phase === 'ready') return Promise.resolve(true);
    setError(null);
    setProgress({ phase: 'starting' });
    const work = (async () => {
      try {
        await prepare(id, (next) => {
          if (mounted.current) setProgress(next);
        });
        if (mounted.current) {
          setProgress({ phase: 'ready' });
          onPrepared?.();
        }
        return true;
      } catch (cause) {
        if (mounted.current) {
          setProgress(null);
          setError(
            String(cause).includes('PROVIDER_INSUFFICIENT_SPACE')
              ? `There isn’t enough free space for ${name}. Free some space and try again.`
              : `Couldn’t prepare ${name}. Try again.`,
          );
        }
        return false;
      }
    })().finally(() => {
      pending.current = null;
    });
    pending.current = work;
    return work;
  };
  return { progress, error, start };
}
