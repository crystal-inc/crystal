import type { BaseNode } from './types';
import { textFragmentToPmJson, type TextDocJson } from './text/textDocFragment';

/**
 * Every image a node draws: its image component's `src`, each image fill or
 * stroke paint, and every image an instance override puts on one of its layers.
 * A `data:` URL carries its own bytes and is not a key.
 */
export function nodeImageSources(node: BaseNode): string[] {
  return imageSources(node, undefined, true);
}

/** Which images count: the node's own, or also those its overrides place. */
export interface NodeImageScope {
  /** Include images an instance override places on a layer (default true). An
   * override of a layer the component no longer has places nothing. */
  readonly overrides?: boolean;
}

/** Content-addressed image references, excluding self-contained inline sources. */
export function nodeImageKeys(node: BaseNode): string[] {
  return contentAddressed(imageSources(node, undefined, true));
}

/**
 * {@link nodeImageKeys} of a node whose text body the caller already read, or
 * kept apart from the node (a frozen copy). `undefined` reads the node's own.
 */
export function nodeImageKeysOfText(
  node: BaseNode,
  textJson: TextDocJson | undefined,
  scope?: NodeImageScope,
): string[] {
  return contentAddressed(
    imageSources(node, textJson, scope?.overrides ?? true),
  );
}

function contentAddressed(sources: readonly string[]): string[] {
  return sources.filter((source) => !source.startsWith('data:'));
}

function imageSources(
  node: BaseNode,
  textJson: TextDocJson | undefined,
  overrides: boolean,
): string[] {
  const keys: string[] = [];
  const src = node.components.image?.src;
  if (src) keys.push(src);
  for (const item of [
    ...(node.components.fills?.fills ?? []),
    ...(node.components.strokes?.strokes ?? []),
  ]) {
    if (item.paint.type === 'image') keys.push(item.paint.imageHash);
  }
  const scan = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) scan(item);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (record.type === 'image' && typeof record.imageHash === 'string')
      keys.push(record.imageHash);
    for (const child of Object.values(record)) scan(child);
  };
  const text = node.components.text;
  scan(textJson ?? (text && textFragmentToPmJson(text.doc)));
  if (!overrides) return [...new Set(keys)];
  for (const { property, value } of node.components.instanceOverrides
    ?.properties ?? []) {
    if (
      property.kind === 'component-field' &&
      property.component === 'image' &&
      property.path[0] === 'src' &&
      value.kind === 'value' &&
      typeof value.value === 'string' &&
      value.value !== ''
    )
      keys.push(value.value);
    else scan(value);
  }
  return [...new Set(keys)];
}
