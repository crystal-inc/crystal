import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesignTool } from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { hostSessionCarrier } from '@/features/auth/sessionCarrier';
import { apiClient } from '@/shared/api/client';
import { orpc } from '@/shared/api/orpc';
import { connectDesignTool } from './connectDesignTool';

const NAMES = { figma: 'Figma', paper: 'Paper' } satisfies Record<
  DesignTool,
  string
>;

/** Whether this server can connect accounts to the tool, and whether this one is. */
export function useDesignToolStatus(
  tool: DesignTool,
  { staleTime = 0 }: { readonly staleTime?: number } = {},
) {
  // A server without connections, or one out of reach, answers nothing.
  const status = useQuery({
    ...orpc.designConnections.status.queryOptions(),
    retry: false,
    staleTime,
  });
  return status.data?.[tool];
}

/** The signed-in account's connection to a design tool, made and ended here. */
export function useDesignConnection(tool: DesignTool) {
  const name = NAMES[tool];
  const client = useQueryClient();
  const attempt = useRef<AbortController | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useMountEffect(() => () => attempt.current?.abort());
  const status = useDesignToolStatus(tool);

  const refresh = () =>
    client.invalidateQueries({ queryKey: orpc.designConnections.key() });

  const connecting = useMutation({
    // Never kept for later: a window opens only for the click, and the dialog may be gone.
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
      if (current.signal.aborted) return;
      if (outcome === 'blocked')
        setProblem(
          `Your browser blocked the ${name} window. Allow it and retry.`,
        );
      if (outcome === 'connected') await refresh();
    },
    onError: () => setProblem(`Could not connect ${name}. Please try again.`),
  });
  const disconnecting = useMutation({
    networkMode: 'always',
    mutationFn: () => apiClient.designConnections.disconnect({ tool }),
    onSuccess: refresh,
    onError: () =>
      setProblem(`Could not disconnect ${name}. Please try again.`),
  });

  return {
    state: !status?.available
      ? ('unavailable' as const)
      : status.connected
        ? ('connected' as const)
        : ('disconnected' as const),
    waiting: connecting.isPending,
    problem,
    connect: () => connecting.mutate(),
    disconnect: () => disconnecting.mutate(),
    disconnecting: disconnecting.isPending,
  };
}
