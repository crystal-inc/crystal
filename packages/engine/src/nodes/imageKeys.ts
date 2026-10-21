import type { BaseNode } from './types';

/**
 * Every image a node draws: its image component's `src` and each image fill or
 * stroke paint. A `data:` URL carries its own bytes and is not a key.
 */
export function nodeImageKeys(node: BaseNode): string[] {
  const keys: string[] = [];
  const src = node.components.image?.src;
  if (src && !src.startsWith('data:')) keys.push(src);
  for (const item of [
    ...(node.components.fills?.fills ?? []),
    ...(node.components.strokes?.strokes ?? []),
  ]) {
    if (item.paint.type === 'image' && !item.paint.imageHash.startsWith('data:'))
      keys.push(item.paint.imageHash);
  }
  return keys;
}
