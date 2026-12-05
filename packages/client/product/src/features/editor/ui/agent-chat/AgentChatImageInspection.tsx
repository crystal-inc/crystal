import { ChatClipboardAttachment } from '../ai/clipboard/ChatClipboardAttachment';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import type { ReactNode } from 'react';
import { useAgentImageInspectionQueries } from '@/features/agent/queries/useAgentImageInspectionQueries';
import type { AgentInspectionImage } from '@/features/agent/domain/agentArtifacts';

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
  const queries = useAgentImageInspectionQueries(scope, sources, read);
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
