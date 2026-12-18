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
  const [byStage, setByStage] = useState(false);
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
    setByStage(false);
    setProgress({ phase: 'starting' });
    const work = (async () => {
      try {
        await prepare(id, (next) => {
          if (!mounted.current || next.phase === 'ready') return;
          if (next.phase === 'installing' || next.phase === 'downloading')
            setByStage(next.phase === 'installing');
          setProgress(next);
        });
        if (mounted.current) setProgress({ phase: 'ready' });
        // The native install outlives its row when the catalog closes or is filtered.
        onPrepared?.();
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
  return { progress, byStage, error, start };
}
