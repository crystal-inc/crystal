import type { BaseNode } from '../nodes/types';
import type { SourceImportPage } from './source-ir/types';

/**
 * A page's nodes with each image node pointing at its asset by key, the way an
 * image fill does. The inline `data:` URL an importer captured is dropped: the
 * bytes are already staged once under that key, and a document that carried
 * them a second time inside a node paid for them twice in every snapshot.
 */
export function bindImageNodeAssets(
  page: Pick<SourceImportPage, 'nodes' | 'imageNodeAssets'>,
): readonly BaseNode[] {
  if (page.imageNodeAssets.size === 0) return page.nodes;
  return page.nodes.map((node) =>
    bindImageNodeAsset(node, page.imageNodeAssets),
  );
}

export function bindImageNodeAsset(
  node: BaseNode,
  assets: SourceImportPage['imageNodeAssets'],
): BaseNode {
  const image = node.components.image;
  if (!image) return node;
  const key = assets.get(node.id);
  if (key === undefined || image.src === key) return node;
  return {
    ...node,
    components: { ...node.components, image: { ...image, src: key } },
  };
}
