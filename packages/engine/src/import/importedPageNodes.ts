import { boundNodeName } from '../nodes/nodeName';
import type { BaseNode } from '../nodes/types';
import { bindImageNodeAssets } from './bindImageNodeAssets';
import type { SourceImportPage } from './source-ir/types';

/**
 * The nodes an import writes for one page: image nodes bound to their assets
 * ({@link bindImageNodeAssets}) and every layer name cut to the longest a
 * document holds, since an import keeps going rather than refusing a file
 * over one name. `cutNameIds` lists the layers whose name was cut.
 */
export function importedPageNodes(
  page: Pick<SourceImportPage, 'nodes' | 'imageNodeAssets'>,
): {
  readonly nodes: readonly BaseNode[];
  readonly cutNameIds: readonly string[];
} {
  const cutNameIds: string[] = [];
  const nodes = bindImageNodeAssets(page).map((node) => {
    const name = boundNodeName(node.name);
    if (name === node.name) return node;
    cutNameIds.push(node.id);
    return { ...node, name };
  });
  return { nodes, cutNameIds };
}
