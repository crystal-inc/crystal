import { useQuery } from '@tanstack/react-query';
import { connectionEnded } from '@/features/design-connections/askDesignTool';
import type { DesignConnection } from '@/features/design-connections/queries/useDesignConnection';
import { orpc } from '@/shared/api/orpc';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { HtmlImportError } from '../HtmlImportError';

const isLimit = (error: unknown) =>
  orpcErrorCode(error) === 'DESIGN_TOOL_LIMIT_REACHED';

/** The files the connected account can open in Paper. */
export function usePaperFiles(connection: DesignConnection) {
  const files = useQuery({
    ...orpc.designConnections.paper.files.queryOptions(),
    enabled: connection.state === 'connected',
    staleTime: 0,
    retry: (tries, error) => tries < 1 && !isLimit(error),
  });
  // Ended in Paper since the last import.
  const ended = connectionEnded(files.error);
  const unreachable =
    connection.state === 'unavailable' || (files.isError && !ended);

  return {
    /** Paper has to let Crystal in first. */
    signedOut: connection.state === 'disconnected' || ended,
    files: (!unreachable && files.data?.files) || [],
    /** Paper has files it did not list. */
    more: files.data?.more ?? false,
    /** The account has Paper's free plan, whose calls are few. */
    free: files.data?.plan === 'free',
    loading: connection.state === 'checking' || files.isLoading,
    problem: !unreachable
      ? null
      : isLimit(files.error)
        ? new HtmlImportError('paper-limit', 'files').userMessage
        : "Couldn't load your Paper files.",
    retry: connection.refresh,
  };
}
