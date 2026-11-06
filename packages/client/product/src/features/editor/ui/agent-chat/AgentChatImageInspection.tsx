import { ChatClipboardAttachment } from '../ai/clipboard/ChatClipboardAttachment';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import type { ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { AgentInspectionImage } from '@/features/agent/domain/agentArtifacts';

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

/** Query owns availability, focus revalidation and cancellation; no inactive query data is retained. */
export function AgentChatImageInspection({
  scope,
  sources,
  read,
  children,
}: Readonly<{
  scope: string;
  sources: readonly AgentInspectionImage[];
  read(source: AgentInspectionImage): Promise<string | null>;
  children(preview: ReactNode, loading: boolean): ReactNode;
}>) {
  const queries = useQueries({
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
  const available = queries.filter((query) => query.data && !query.isError);
  return children(
    available.length ? (
      <div className='flex flex-wrap gap-2'>
        {available.map((query, index) => (
          <ChatClipboardAttachment
            key={query.data}
            attachment={{
              id: `inspection-${scope}-${index}`,
              kind: 'image',
              name: 'design-preview.png',
              previewUrl: query.data!,
            }}
          >
            <FilePreview
              src={query.data!}
              alt='Design preview'
              className='inline-block h-24 max-w-full rounded-[8px] border border-[var(--panel-separator)] object-contain'
              onError={() => void query.refetch()}
            />
          </ChatClipboardAttachment>
        ))}
      </div>
    ) : null,
    queries.some((query) => query.isPending),
  );
}
