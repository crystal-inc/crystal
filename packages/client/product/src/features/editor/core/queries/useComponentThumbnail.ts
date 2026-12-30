import { useQuery } from '@tanstack/react-query';
import type { ComponentIndexReader } from '@repo/engine/scene';
import { serializeNodeToSvgWithImages } from '@repo/engine/svg-export';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { createTextGeometryProvider } from '../operations/textGeometryProvider';
import { thumbnailComponentSources } from './thumbnailComponentSources';

/** The variant a picture shows, and the version of its page it was drawn from. */
export interface ComponentPicture {
  readonly pageId: string;
  readonly variantId: string;
  readonly revision: number;
}

/**
 * A picture of a component's variant, as an SVG data URL, or null
 * while it is drawn or when it cannot be. Drawn only once `enabled` (the card
 * is on screen). A change to its page or a foreign component it draws refreshes
 * the picture while the previous one stays visible.
 *
 * SVG rather than the canvas renderer: the renderer holds only the page on
 * screen, and a component can live on any page.
 */
export function useComponentThumbnail(
  picture: ComponentPicture,
  enabled: boolean,
): string | null {
  const doc = useWorkspaceDoc();
  const key = [
    'component-thumbnail',
    doc.instanceId,
    picture.pageId,
    picture.variantId,
  ] as const;
  const { data } = useQuery<string | null>({
    queryKey: [...key, picture.revision],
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
        picture,
        thumbnailComponentSources(doc, picture.pageId, client, queryKey),
      ),
  });
  return data ?? null;
}

async function drawComponentThumbnail(
  doc: WorkspaceDoc,
  { pageId, variantId }: ComponentPicture,
  components: ComponentIndexReader,
): Promise<string | null> {
  const graph = doc.getPage(pageId)?.sceneGraph;
  const root = graph?.getNode(variantId);
  if (!graph || !root) return null;
  const result = await serializeNodeToSvgWithImages(
    graph,
    root.id,
    {
      text: createTextGeometryProvider(graph),
      contentsOnly: false,
      scene: { pageId, components },
    },
    (key) => doc.loadImage(key),
  );
  return result.ok
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`
    : null;
}
