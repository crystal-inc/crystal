import type { BaseNode } from './types';
import { textFragmentToPmJson, type TextDocJson } from './text/textDocFragment';

/**
 * The node's authored image sources, including inline images. An instance's raw
 * overrides can include dormant layers; resolved occurrences already carry their paint.
 */
export function nodeImageSources(
  node: BaseNode,
  scope?: NodeImageScope,
): string[] {
  return imageSources(node, undefined, scope?.overrides ?? true);
}

/** Which images count: the node's own, or also those its overrides place. */
export interface NodeImageScope {
  /** Include image sources in the authored override list (default true). */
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
  const keys = nodeSurfaceImageSources(node);
  collectTextImageSources(node, textJson, keys);
  if (overrides)
    for (const override of node.components.instanceOverrides?.properties ?? [])
      imageOverrideSources(override, keys);
  return [...new Set(keys)];
}

function visitSurfacePaintSources(
  node: BaseNode,
  visit: (source: string) => void,
): void {
  for (const items of [
    node.components.fills?.fills,
    node.components.strokes?.strokes,
  ]) {
    if (!items) continue;
    for (const { paint } of items)
      if (paint.type === 'image') visit(paint.imageHash);
  }
}

function collectTextImageSources(
  node: BaseNode,
  textJson: TextDocJson | undefined,
  into: string[],
): void {
  const text = node.components.text;
  const body = textJson ?? (text && textFragmentToPmJson(text.doc));
  if (body) collectImagePaintSources(body, into);
}

function visitSurfaceSources(
  node: BaseNode,
  visit: (source: string, field: 'src' | 'paint') => void,
): void {
  const src = node.components.image?.src;
  if (src) visit(src, 'src');
  visitSurfacePaintSources(node, (key) => visit(key, 'paint'));
}

/** Sources on the layer itself: its image, fills and strokes. */
export function nodeSurfaceImageSources(node: BaseNode): string[] {
  const sources: string[] = [];
  visitSurfaceSources(node, (key) => sources.push(key));
  return sources;
}

export type ImageBodyUse = 'linked' | 'required';

/** An image layer can link to an external original. An image paint needs embedded bytes. */
export function imageBodyUse(
  source: string,
  field: 'src' | 'paint',
): ImageBodyUse {
  return field === 'src' && isLinkedImageSource(source) ? 'linked' : 'required';
}

export function nodeSurfaceImageUses(
  node: BaseNode,
): ReadonlyMap<string, ImageBodyUse> | undefined {
  let uses: Map<string, ImageBodyUse> | undefined;
  visitSurfaceSources(node, (key, field) => {
    uses ??= new Map();
    uses.set(key, imageBodyUse(key, field));
  });
  return uses;
}

/** Fills, strokes and rich-text runs name paint assets independently of image.src. */
export function nodeImagePaintSources(
  node: BaseNode,
  textJson?: TextDocJson,
): string[] {
  const keys: string[] = [];
  visitSurfacePaintSources(node, (key) => keys.push(key));
  collectTextImageSources(node, textJson, keys);
  return keys;
}

/** A web URL or explicit path identifies a link. A bare filename can also
 * name a historical document asset. */
export function isLinkedImageSource(src: string): boolean {
  return /^https?:\/\//i.test(src) || /^[^:/?#]*[/?#]/.test(src);
}

/** An authored override in either the scene or its serialized form. */
export function imageOverrideSources(
  override: unknown,
  keys: string[] = [],
): string[] {
  const src = overriddenImageSource(override);
  if (src) keys.push(src);
  else if (isRecord(override)) collectImagePaintSources(override.value, keys);
  return keys;
}

/** The literal image.src override omitted from early v1 file manifests. */
export function overriddenImageSource(override: unknown): string | undefined {
  if (!isRecord(override)) return undefined;
  const { property, value } = override;
  if (
    isRecord(property) &&
    property.kind === 'component-field' &&
    property.component === 'image' &&
    Array.isArray(property.path) &&
    property.path.length === 1 &&
    property.path[0] === 'src' &&
    isRecord(value) &&
    value.kind === 'value' &&
    typeof value.value === 'string' &&
    value.value
  )
    return value.value;
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Image paints in serialized fills, strokes, rich text and override values. */
export function collectImagePaintSources(value: unknown, keys: string[]): void {
  visitImagePaintSources(value, (source) => keys.push(source));
}

/** Visit each image paint in serialized scene data, including rich-text runs. */
export function visitImagePaintSources(
  value: unknown,
  visit: (source: string, paint: Record<string, unknown>) => void,
): void {
  if (Array.isArray(value)) {
    for (const item of value) visitImagePaintSources(item, visit);
  } else if (isRecord(value)) {
    if (value.type === 'image' && typeof value.imageHash === 'string')
      visit(value.imageHash, value);
    for (const child of Object.values(value))
      visitImagePaintSources(child, visit);
  }
}
