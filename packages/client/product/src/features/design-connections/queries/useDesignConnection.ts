import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesignTool } from '@repo/api-contracts';
import { hostSessionCarrier } from '@/features/auth/sessionCarrier';
import { apiClient } from '@/shared/api/client';
import { orpc } from '@/shared/api/orpc';
import { connectDesignTool } from '../connectDesignTool';

const NAMES = { figma: 'Figma', paper: 'Paper' } satisfies Record<
  DesignTool,
  string
>;

export type DesignConnection = ReturnType<typeof useDesignConnection>;

/** The signed-in account's connection to a design tool, made here. */
export function useDesignConnection(tool: DesignTool) {
  const name = NAMES[tool];
  const client = useQueryClient();
  const attempt = useRef<AbortController | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A server without connections, or one out of reach, answers nothing.
  const asked = useQuery({
    ...orpc.designConnections.status.queryOptions(),
    retry: false,
    staleTime: 0,
  });
  const status = asked.data?.[tool];

  const refresh = () =>
    client.invalidateQueries({ queryKey: orpc.designConnections.key() });

  /** Another account may be behind the connection now: nothing read through the last one stays. */
  const readAnew = async () => {
    await Promise.all([
      client.invalidateQueries({
        queryKey: orpc.designConnections.status.key(),
      }),
      client.resetQueries({ queryKey: orpc.designConnections[tool].key() }),
    ]);
  };

  // Outlives the menu or window it was started from: what the user agrees to in the browser
  // counts, though they pressed something else here meanwhile.
  const connecting = useMutation({
    // Never kept for later: a window opens only for the click.
    networkMode: 'always',
    mutationFn: async () => {
      // Asked again: the last window was closed or never opened.
      attempt.current?.abort();
      const current = new AbortController();
      attempt.current = current;
      setProblem(null);
      const outcome = await connectDesignTool(tool, {
        api: apiClient.designConnections,
        carrier: hostSessionCarrier(),
        signal: current.signal,
      });
      if (current.signal.aborted) return 'given-up';
      if (outcome === 'blocked')
        setProblem(
          `Your browser blocked the ${name} window. Allow it and retry.`,
        );
      if (outcome === 'connected') await readAnew();
      return outcome;
    },
    onError: () => setProblem(`Could not connect ${name}. Please try again.`),
  });
  return {
    /** What the tool is called. */
    name,
    state: asked.isPending
      ? ('checking' as const)
      : !status?.available
        ? ('unavailable' as const)
        : status.connected
          ? ('connected' as const)
          : ('disconnected' as const),
    problem,
    /** The sign-in is open in the browser. */
    waiting: connecting.isPending,
    /**
     * Opens the tool's sign-in; for a connected account, to choose another. `onEnd` hears whether
     * it connected, unless the user gave up or left where they started it.
     */
    connect: (onEnd?: (connected: boolean) => void) =>
      connecting.mutate(undefined, {
        onSuccess: (outcome) => {
          if (outcome !== 'given-up') onEnd?.(outcome === 'connected');
        },
        onError: () => onEnd?.(false),
      }),
    refresh: () => void refresh(),
  };
}
