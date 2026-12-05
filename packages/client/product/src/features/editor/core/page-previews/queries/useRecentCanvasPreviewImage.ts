import { useQuery } from '@tanstack/react-query';
import { getPrimaryContent } from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { getWorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { createPagePreviewFallbackRenderer } from '../pagePreviewFallbackRenderer';

export function useRecentCanvasPreviewImage({
  doc,
  page,
  pageId,
  viewKey,
  revision,
  color,
  format,
  enabled,
}: {
  doc: WorkspaceDoc;
  page: WorkspacePage | undefined;
  pageId: string;
  viewKey: string;
  revision: string;
  color: string;
  format: 'jpg' | 'png';
  enabled: boolean;
}) {
  const previewKey = [
    'recent-canvas-preview',
    viewKey,
    pageId,
    format,
    format === 'png' ? 'transparent' : color,
  ] as const;

  // The catalog stores opaque JPEGs. Alpha previews have their own cache entry.
  return useQuery({
    queryKey: [...previewKey, revision],
    placeholderData: (previous, query) =>
      previewKey.every((value, index) => query?.queryKey[index] === value)
        ? previous
        : undefined,
    enabled,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async () => {
      if (!page || getPrimaryContent(page.sceneGraph) === null) return null;
      const renderer = createPagePreviewFallbackRenderer();
      const readImage = getWorkspaceDocumentImageReader(doc);
      try {
        const copy = await renderer.open(
          doc.captureSnapshot(),
          readImage ?? ((image) => doc.loadImage(image)),
        );
        const result = await copy.render({ pageId, background: color, format });
        return new Blob([new Uint8Array(result.bytes)], {
          type: result.mimeType,
        });
      } finally {
        await renderer.destroy();
      }
    },
  });
}
