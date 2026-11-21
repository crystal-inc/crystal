import { useQuery } from '@tanstack/react-query';
import type { ComponentIndexReader } from '@repo/engine/scene';
import { serializeNodeToSvgWithImages } from '@repo/engine/svg-export';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { createTextGeometryProvider } from '../operations/textGeometryProvider';
import { thumbnailComponentSources } from '../components/thumbnailComponentSources';
import type { DocumentComponentEntry } from '../components/documentComponents';

/**
 * A picture of a component's default variant, as an SVG data URL, or null
 * while it is drawn or when it cannot be. Drawn only once `enabled` (the card
 * is on screen). A change to its page or a foreign component it draws refreshes
 * the picture while the previous one stays visible.
 *
 * SVG rather than the canvas renderer: the renderer holds only the page on
 * screen, and a component can live on any page.
 */
export function useComponentThumbnail(
  entry: DocumentComponentEntry,
  enabled: boolean,
): string | null {
  const doc = useWorkspaceDoc();
  const key = [
    'component-thumbnail',
    doc.instanceId,
    entry.pageId,
    entry.defaultVariantId,
  ] as const;
  const { data } = useQuery<string | null>({
    queryKey: [...key, entry.revision],
    placeholderData: (previous, query) =>
      key.every((value, index) => query?.queryKey[index] === value)
        ? previous
        : undefined,
    enabled,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: ({ client, queryKey }) =>
      drawComponentThumbnail(
        doc,
        entry,
        thumbnailComponentSources(doc, entry.pageId, client, queryKey),
      ),
  });
  return data ?? null;
}

async function drawComponentThumbnail(
  doc: WorkspaceDoc,
  entry: DocumentComponentEntry,
  components: ComponentIndexReader,
): Promise<string | null> {
  const graph = doc.getPage(entry.pageId)?.sceneGraph;
  const root = graph?.getNode(entry.defaultVariantId);
  if (!graph || !root) return null;
  const result = await serializeNodeToSvgWithImages(
    graph,
    root.id,
    {
      text: createTextGeometryProvider(graph),
      contentsOnly: false,
      scene: { pageId: entry.pageId, components },
    },
    (key) => doc.loadImage(key),
  );
  return result.ok
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`
    : null;
}
