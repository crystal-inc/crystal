import type { BaseNode } from './types';
import { textFragmentToPmJson } from './text/textDocFragment';

/**
 * Every image a node draws: its image component's `src` and each image fill or
 * stroke paint. A `data:` URL carries its own bytes and is not a key.
 */
export function nodeImageSources(node: BaseNode): string[] {
  const keys: string[] = [];
  const src = node.components.image?.src;
  if (src) keys.push(src);
  for (const item of [
    ...(node.components.fills?.fills ?? []),
    ...(node.components.strokes?.strokes ?? []),
  ]) {
    if (item.paint.type === 'image')
      keys.push(item.paint.imageHash);
  }
  const scan = (value: unknown): void => {
    if (Array.isArray(value)) { for (const item of value) scan(item); return; }
    if (value === null || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (record.type === 'image' && typeof record.imageHash === 'string') keys.push(record.imageHash);
    for (const child of Object.values(record)) scan(child);
  };
  if (node.components.text) scan(textFragmentToPmJson(node.components.text.doc));
  scan(node.components.instanceOverrides?.properties);
  return [...new Set(keys)];
}


/** Content-addressed image references, excluding self-contained inline sources. */
export function nodeImageKeys(node: BaseNode): string[] {
  return nodeImageSources(node).filter((source) => !source.startsWith('data:'));
}
