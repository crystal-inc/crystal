import { boundNodeName } from '../nodes/nodeName';
import type { BaseNode } from '../nodes/types';
import { bindImageNodeAsset } from './bindImageNodeAssets';
import type { SourceImportPage } from './source-ir/types';

/**
 * Prepares one page for import by binding image assets and capping layer names
 * in a single pass. `cutNameIds` lists the layers whose names were cut.
 */
export function importedPageNodes({
  nodes: source,
  imageNodeAssets,
}: Pick<SourceImportPage, 'nodes' | 'imageNodeAssets'>): {
  readonly nodes: readonly BaseNode[];
  readonly cutNameIds: readonly string[];
} {
  const cutNameIds: string[] = [];
  let nodes: BaseNode[] | undefined;
  for (let index = 0; index < source.length; index += 1) {
    const node = source[index]!;
    const bound = bindImageNodeAsset(node, imageNodeAssets);
    const name = boundNodeName(node.name);
    const cutName = name !== node.name;
    if (!cutName && bound === node) continue;
    nodes ??= source.slice();
    if (cutName) cutNameIds.push(node.id);
    nodes[index] = cutName ? { ...bound, name } : bound;
  }
  return { nodes: nodes ?? source, cutNameIds };
}
