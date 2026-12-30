import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { hostSessionCarrier } from '@/features/auth/sessionCarrier';
import { connectDesignTool } from '@/features/design-connections/connectDesignTool';
import { apiClient } from '@/shared/api/client';
import { orpc } from '@/shared/api/orpc';
import { orpcErrorCode } from '@/shared/api/orpcError';

/** The signed-in account's connection to Paper, and the files it can open there. */
export function usePaperConnection() {
  const client = useQueryClient();
  const attempt = useRef<AbortController | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useMountEffect(() => () => attempt.current?.abort());

  // A server without connections, or one out of reach, leaves pasting.
  const status = useQuery({
    ...orpc.designConnections.status.queryOptions(),
    retry: false,
    staleTime: 0,
  });
  const paper = status.data?.paper;
  const files = useQuery({
    ...orpc.designConnections.paper.files.queryOptions(),
    enabled: paper?.available === true && paper.connected,
    staleTime: 0,
  });
  // Ended in Paper since the last import.
  const ended = orpcErrorCode(files.error) === 'DESIGN_TOOL_NOT_CONNECTED';

  const refresh = () =>
    client.invalidateQueries({ queryKey: orpc.designConnections.key() });

  const connecting = useMutation({
    mutationFn: async () => {
      // Asked again: the last window was closed or never opened.
      attempt.current?.abort();
      const current = new AbortController();
      attempt.current = current;
      setProblem(null);
      const outcome = await connectDesignTool('paper', {
        api: apiClient.designConnections,
        carrier: hostSessionCarrier(),
        signal: current.signal,
      });
      if (current.signal.aborted) return;
      if (outcome === 'blocked')
        setProblem(
          'Your browser blocked the Paper window. Allow it and retry.',
        );
      if (outcome === 'connected') await refresh();
    },
    onError: () => setProblem('Could not connect Paper. Please try again.'),
  });
  const disconnecting = useMutation({
    mutationFn: () => apiClient.designConnections.disconnect({ tool: 'paper' }),
    onSuccess: refresh,
    onError: () => setProblem('Could not disconnect Paper. Please try again.'),
  });

  return {
    state: !paper?.available
      ? ('unavailable' as const)
      : paper.connected && !ended
        ? ('connected' as const)
        : ('disconnected' as const),
    files: files.data?.files ?? [],
    /** Paper has files it did not list. */
    more: files.data?.more ?? false,
    loading: files.isLoading,
    filesFailed: files.isError && !ended,
    retryFiles: () => void files.refetch(),
    waiting: connecting.isPending,
    problem,
    connect: () => connecting.mutate(),
    disconnect: () => disconnecting.mutate(),
    disconnecting: disconnecting.isPending,
  };
}
