import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type {
  LocalAiHost,
  ManagedProvider,
  ProviderPreparationProgress,
} from '@/platform';

export function useProviderPreparation(
  prepare: NonNullable<LocalAiHost['prepareProvider']>,
  provider: ManagedProvider,
  name: string,
) {
  const [progress, setProgress] = useState<
    ProviderPreparationProgress | { phase: 'starting' } | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useMountEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  });

  const start = async () => {
    if (pending.current || progress?.phase === 'ready') return;
    pending.current = true;
    setError(null);
    setProgress({ phase: 'starting' });
    try {
      await prepare(provider, (next) => {
        if (mounted.current) setProgress(next);
      });
    } catch (cause) {
      if (mounted.current) {
        setProgress(null);
        setError(
          String(cause).includes('PROVIDER_INSUFFICIENT_SPACE')
            ? `There isn’t enough free space for ${name}. Free some space and try again.`
            : `Couldn’t prepare ${name}. Try again.`,
        );
      }
    } finally {
      pending.current = false;
    }
  };
  return { progress, error, start };
}
