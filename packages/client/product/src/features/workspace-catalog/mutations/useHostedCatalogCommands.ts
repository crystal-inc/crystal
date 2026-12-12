import { useLayoutEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import type { HostedCatalogRuntime } from '../hostedCatalogApi';
import { useWorkspaceCatalogResourceCache } from '../queries/useWorkspaceCatalogResourceCache';

/**
 * Hosted catalog commands from one mounted surface: one at a time, each bound to the identity it
 * started under (the hosted session, plus whatever the surface manages), and followed by a catalog
 * refresh. A command whose surface unmounted, was cancelled or changed identity returns `null`;
 * an actionable failure stays on the mutation for the surface to show.
 */
export function useHostedCatalogCommands(options: {
  /** What the commands act for; a change retires commands in flight. */
  identity: string;
  /** Refresh the catalog after a failed command as well, since it may have partly applied. */
  refreshOnFailure: boolean;
}) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const cache = useWorkspaceCatalogResourceCache();
  const alive = useRef(false);
  const generation = useRef(0);
  const pending = useRef<number | null>(null);
  const current = useRef(options.identity);
  useLayoutEffect(() => {
    current.current = options.identity;
  });
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current += 1;
    };
  });
  const assertCurrent = (attempt: number) => {
    if (
      !alive.current ||
      generation.current !== attempt ||
      current.current !== options.identity
    )
      throw new DOMException('Catalog command ended.', 'AbortError');
    if (hosted?.version !== 2)
      throw new Error('The hosted catalog is unavailable.');
    hosted.scope.assertActive();
  };
  const mutation = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: (command: () => Promise<unknown>) => command(),
  });
  const refresh = async (attempt: number) => {
    assertCurrent(attempt);
    await cache.invalidate();
    assertCurrent(attempt);
  };
  const run = async <T>(
    command: (hosted: HostedCatalogRuntime) => Promise<T>,
    complete?: (result: T, guard: () => void) => Promise<void>,
  ): Promise<T | null> => {
    if (pending.current !== null) return null;
    const attempt = ++generation.current;
    pending.current = attempt;
    let result: T | null = null;
    try {
      await mutation.mutateAsync(async () => {
        assertCurrent(attempt);
        let value: T;
        try {
          value = await command(hosted!);
        } catch (error) {
          if (options.refreshOnFailure) await refresh(attempt);
          throw error;
        }
        await refresh(attempt);
        if (complete) await complete(value, () => assertCurrent(attempt));
        assertCurrent(attempt);
        result = value;
      });
    } catch {
      // The mutation retains its actionable failure. Obsolete completions return no result.
    } finally {
      if (pending.current === attempt) pending.current = null;
    }
    return result;
  };
  return {
    run,
    /** Whether a command is in flight, for gestures that must wait for it. */
    busy: () => pending.current !== null,
    /** Starts a gesture that is not a command but must end with the surface, like one. */
    begin: () => ++generation.current,
    assertCurrent,
    isPending: mutation.isPending,
    isError: mutation.isError,
    reset: mutation.reset,
    cancel: () => {
      generation.current += 1;
      pending.current = null;
      mutation.reset();
    },
  };
}
