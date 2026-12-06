import { useQueries } from '@tanstack/react-query';
import type { AgentInspectionImage } from '../domain/agentArtifacts';

/** Decode with the same browser image loader used by the visible preview. */
function canDisplayImage(src: string, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const image = new Image();
    const cleanup = () => {
      image.onload = null;
      image.onerror = null;
      signal.removeEventListener('abort', abort);
      image.removeAttribute('src');
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    image.onload = () => {
      cleanup();
      resolve(true);
    };
    image.onerror = () => {
      cleanup();
      resolve(false);
    };
    signal.addEventListener('abort', abort, { once: true });
    image.src = src;
  });
}

export function useAgentImageInspectionQueries(
  scope: string,
  sources: readonly AgentInspectionImage[],
  read: (source: AgentInspectionImage) => Promise<string | null>,
) {
  return useQueries({
    queries: sources.map((source) => ({
      queryKey: ['agent-image-inspection', scope, source],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const src = await read(source);
        if (!src || !(await canDisplayImage(src, signal))) return null;
        return src;
      },
      retry: false,
      gcTime: 0,
      staleTime: source.kind === 'file' ? 0 : Infinity,
      refetchOnWindowFocus: true,
    })),
  });
}
