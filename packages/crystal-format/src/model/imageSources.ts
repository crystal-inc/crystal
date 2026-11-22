import {
  overriddenImageSource,
  visitImagePaintSources,
} from '@repo/engine/nodes';
import type { CrystalNode } from './types';

type ImageKind = 'src' | 'paint';

function visitFields(
  node: CrystalNode,
  visit: (
    source: string,
    kind: ImageKind,
    owner: Record<string, unknown>,
    field: string,
  ) => void,
): void {
  const attrs = node.attrs;
  if (typeof attrs.src === 'string' && attrs.src)
    visit(attrs.src, 'src', attrs, 'src');
  if (Array.isArray(attrs.overrides)) {
    for (const override of attrs.overrides) {
      const source = overriddenImageSource(override);
      if (source) visit(source, 'src', override.value, 'value');
    }
  }
  const paint = (key: string, owner: Record<string, unknown>) =>
    visit(key, 'paint', owner, 'imageHash');
  visitImagePaintSources(attrs, paint);
  visitImagePaintSources(node.text, paint);
}

/** Authored image fields from the serialized snapshot, including inactive overrides. */
export function visitCrystalImageSources(
  node: CrystalNode,
  visit: (source: string, kind: ImageKind) => void,
): void {
  visitFields(node, visit);
}

export function remapCrystalImageSources(
  node: CrystalNode,
  aliases: ReadonlyMap<string, string>,
): CrystalNode {
  let affected = false;
  visitCrystalImageSources(node, (key) => {
    if (aliases.has(key)) affected = true;
  });
  if (!affected) return node;
  const copy = structuredClone(node);
  visitFields(copy, (key, _kind, owner, field) => {
    const alias = aliases.get(key);
    if (alias !== undefined) owner[field] = alias;
  });
  return copy;
}
