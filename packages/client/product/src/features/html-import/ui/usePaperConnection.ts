import { useQuery } from '@tanstack/react-query';
import { useDesignConnection } from '@/features/design-connections/useDesignConnection';
import { orpc } from '@/shared/api/orpc';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { HtmlImportError } from '../HtmlImportError';

const isLimit = (error: unknown) =>
  orpcErrorCode(error) === 'DESIGN_TOOL_LIMIT_REACHED';

/** The signed-in account's connection to Paper, and the files it can open there. */
export function usePaperConnection() {
  const connection = useDesignConnection('paper');
  const files = useQuery({
    ...orpc.designConnections.paper.files.queryOptions(),
    enabled: connection.state === 'connected',
    staleTime: 0,
    retry: (tries, error) => tries < 1 && !isLimit(error),
  });
  // Ended in Paper since the last import.
  const ended = orpcErrorCode(files.error) === 'DESIGN_TOOL_NOT_CONNECTED';

  return {
    ...connection,
    state:
      connection.state === 'connected' && ended
        ? ('disconnected' as const)
        : connection.state,
    files: files.data?.files ?? [],
    /** Paper has files it did not list. */
    more: files.data?.more ?? false,
    loading: files.isLoading,
    filesProblem:
      !files.isError || ended
        ? null
        : isLimit(files.error)
          ? new HtmlImportError('paper-limit', 'files').userMessage
          : 'Could not load your Paper files.',
    retryFiles: () => void files.refetch(),
  };
}
