import type { BaseNode, ValueSource } from '@repo/engine/nodes';
import { replaceReference } from '@repo/engine/tokens';

/** A rename preview reads source ownership in the same namespace as its token snapshot. */
export function remapPropertySourceNodeReferences(
  node: BaseNode,
  oldPath: string,
  newPath: string,
): BaseNode {
  const original = node.components.valueSources?.sources;
  if (!original) return node;
  let sources: Record<string, ValueSource> | undefined;
  for (const [key, value] of Object.entries(original)) {
    const source = replaceReference(value.source, oldPath, newPath);
    if (source === value.source) continue;
    sources ??= { ...original };
    sources[key] = { ...value, source };
  }
  return sources
    ? { ...node, components: { ...node.components, valueSources: { sources } } }
    : node;
}
