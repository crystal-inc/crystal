import { useQuery } from '@tanstack/react-query';
import { nodeImageKeys } from '@repo/engine/nodes';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import { encodeImageDataUrl } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { createTextGeometryProvider } from '../operations/textGeometryProvider';
import type { DocumentComponentEntry } from '../components/documentComponents';

/**
 * A picture of a component's default variant, as an SVG data URL, or null
 * while it is drawn or when it cannot be. Drawn only once `enabled` (the card
 * is on screen) and again when the component's page changes; the last picture
 * stays up meanwhile.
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
    doc.id,
    entry.pageId,
    entry.defaultVariantId,
  ] as const;
  const { data } = useQuery({
    queryKey: [...key, entry.revision],
    placeholderData: (previous, query) =>
      key.every((value, index) => query?.queryKey[index] === value)
        ? previous
        : undefined,
    enabled,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: () => drawComponentThumbnail(doc, entry),
  });
  return data ?? null;
}

async function drawComponentThumbnail(
  doc: WorkspaceDoc,
  entry: DocumentComponentEntry,
): Promise<string | null> {
  const graph = doc.getPage(entry.pageId)?.sceneGraph;
  const root = graph?.getNode(entry.defaultVariantId);
  if (!graph || !root) return null;
  const keys = new Set(
    [root, ...graph.getDescendants(root.id)].flatMap(nodeImageKeys),
  );
  const images = new Map<string, string>();
  await Promise.all(
    [...keys].map(async (imageKey) => {
      const bytes = await doc.loadImage(imageKey);
      if (bytes) images.set(imageKey, encodeImageDataUrl(bytes));
    }),
  );
  const result = serializeNodeToSvg(graph, root.id, {
    image: (hash) => images.get(hash) ?? null,
    text: createTextGeometryProvider(graph),
    contentsOnly: false,
    scene: { pageId: entry.pageId, components: doc.componentIndex },
  });
  return result.ok
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`
    : null;
}
