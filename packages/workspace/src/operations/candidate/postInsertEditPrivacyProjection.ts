import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import { COMPONENT_PREFIXES } from '@repo/engine/scene';
import { deepFreeze, hashCanonicalJsonValue } from '@repo/shared';
import * as Y from 'yjs';
import {
  POST_INSERT_EDIT_CAPTURE_LIMITS,
  POST_INSERT_EDIT_CATEGORIES,
  type PostInsertEditCategoryV1,
} from './postInsertEditContract';

export type PostInsertEditTextLengthBucket =
  '0' | '1-16' | '17-64' | '65-256' | '257+';

export interface PostInsertEditNodeProjectionV1 {
  readonly id: string;
  readonly type: BaseNode['type'];
  readonly parentId: string | null;
  readonly componentKeys: readonly (keyof NodeComponents)[];
  readonly geometry: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    flipHorizontal: boolean;
  }>;
  readonly textLengthBucket: PostInsertEditTextLengthBucket | null;
}

export interface PostInsertEditNodeChangeSummaryV1 {
  readonly nodeCounts: Readonly<{
    added: number;
    removed: number;
    movedOrReparented: number;
    changed: number;
  }>;
  readonly categoryCounts: Readonly<Record<PostInsertEditCategoryV1, number>>;
}

const GEOMETRY_COMPONENTS = new Set<keyof NodeComponents>(['transform']);
const LAYOUT_COMPONENTS = new Set<keyof NodeComponents>([
  'children',
  'layoutChild',
  'constraints',
  'layoutGrids',
]);
const STYLE_COMPONENTS = new Set<keyof NodeComponents>([
  'appearance',
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'cornerSmoothing',
]);
const CONTENT_COMPONENTS = new Set<keyof NodeComponents>([
  'text',
  'points',
  'arrowheads',
  'image',
  'path',
  'radialShape',
]);
const COMPONENT_COMPONENTS = new Set<keyof NodeComponents>([
  'componentSet',
  'componentVariant',
  'componentLayer',
  'componentPropertyDefs',
  'componentPropertyRefs',
  'componentProperties',
  'instance',
  'instanceOverrides',
]);
const VARIABLE_COMPONENTS = new Set<keyof NodeComponents>([
  'valueSources',
  'variableModeOverrides',
]);
const METADATA_COMPONENTS = new Set<keyof NodeComponents>(['exportSettings']);
const KNOWN_COMPONENTS = new Set<string>(COMPONENT_PREFIXES);

export function postInsertEditTextLengthBucket(
  length: number,
): PostInsertEditTextLengthBucket {
  if (!Number.isSafeInteger(length) || length < 0)
    throw sanitizedProjectionError();
  if (length === 0) return '0';
  if (length <= 16) return '1-16';
  if (length <= 64) return '17-64';
  if (length <= 256) return '65-256';
  return '257+';
}

function textLength(value: Y.XmlFragment): number {
  let total = 0;
  const visit = (node: Y.XmlFragment | Y.XmlElement | Y.XmlText): void => {
    if (node instanceof Y.XmlText) {
      total += node.length;
      return;
    }
    if (node instanceof Y.XmlFragment) {
      for (const child of node.toArray()) {
        if (child instanceof Y.XmlText || child instanceof Y.XmlFragment) {
          visit(child);
        }
      }
    }
  };
  visit(value);
  return total;
}

function sanitizedProjectionError(): Error {
  return new Error('Invalid post-insert edit privacy projection');
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw sanitizedProjectionError();
  return value;
}

export function projectPostInsertEditNode(
  node: BaseNode,
): PostInsertEditNodeProjectionV1 {
  try {
    const componentKeys = Object.keys(node.components)
      .filter(
        (key) =>
          KNOWN_COMPONENTS.has(key) &&
          node.components[key as keyof NodeComponents] !== undefined,
      )
      .sort() as (keyof NodeComponents)[];
    const transform = node.components.transform;
    const projection = Object.assign(
      Object.create(null) as PostInsertEditNodeProjectionV1,
      {
        id: node.id,
        type: node.type,
        parentId: node.parentId,
        componentKeys,
        geometry: Object.assign(Object.create(null), {
          x: finite(transform.x),
          y: finite(transform.y),
          width: finite(transform.width),
          height: finite(transform.height),
          rotation: finite(transform.rotation),
          flipHorizontal: transform.flipHorizontal === true,
        }),
        textLengthBucket: node.components.text
          ? postInsertEditTextLengthBucket(textLength(node.components.text.doc))
          : null,
      },
    );
    return deepFreeze(projection);
  } catch {
    throw sanitizedProjectionError();
  }
}

export function projectPostInsertEditPrivacy(
  nodes: ReadonlyMap<string, BaseNode>,
): readonly PostInsertEditNodeProjectionV1[] {
  try {
    if (nodes.size > POST_INSERT_EDIT_CAPTURE_LIMITS.maxAttributedNodes) {
      throw sanitizedProjectionError();
    }
    const projections = [...nodes.values()]
      .map((node) => projectPostInsertEditNode(node))
      .sort((left, right) => left.id.localeCompare(right.id));
    return deepFreeze(projections);
  } catch {
    throw sanitizedProjectionError();
  }
}

export function hashPostInsertEditPrivacyProjection(
  nodes: ReadonlyMap<string, BaseNode>,
): string {
  return hashProjectedPostInsertEditPrivacy(
    projectPostInsertEditPrivacy(nodes),
  );
}

/** @internal Hashes an already-sanitized immutable projection snapshot. */
export function hashProjectedPostInsertEditPrivacy(
  projection: readonly PostInsertEditNodeProjectionV1[],
): string {
  return hashCanonicalJsonValue({
    domain: 'post-insert-edit-privacy-projection-v1',
    value: [...projection].sort((left, right) =>
      left.id.localeCompare(right.id),
    ),
  });
}

function changedCategories(
  before: BaseNode,
  after: BaseNode,
  beforeProjection?: PostInsertEditNodeProjectionV1,
  afterProjection?: PostInsertEditNodeProjectionV1,
  textContentChanged = false,
): Set<PostInsertEditCategoryV1> {
  const categories = new Set<PostInsertEditCategoryV1>();
  if (before.name !== after.name || before.type !== after.type)
    categories.add('metadata');
  if (before.parentId !== after.parentId) categories.add('layout');
  const keys = new Set<keyof NodeComponents>([
    ...(Object.keys(before.components) as (keyof NodeComponents)[]),
    ...(Object.keys(after.components) as (keyof NodeComponents)[]),
  ]);
  for (const key of keys) {
    if (before.components[key] === after.components[key]) continue;
    if (GEOMETRY_COMPONENTS.has(key)) categories.add('geometry');
    if (LAYOUT_COMPONENTS.has(key)) categories.add('layout');
    if (STYLE_COMPONENTS.has(key)) categories.add('style');
    if (CONTENT_COMPONENTS.has(key)) categories.add('content');
    if (COMPONENT_COMPONENTS.has(key)) categories.add('component');
    if (VARIABLE_COMPONENTS.has(key)) categories.add('variable');
    if (METADATA_COMPONENTS.has(key)) categories.add('metadata');
  }
  if (
    beforeProjection?.textLengthBucket !== afterProjection?.textLengthBucket
  ) {
    categories.add('content');
  }
  if (textContentChanged) categories.add('content');
  return categories;
}

export function summarizePostInsertEditNodeChanges(
  before: ReadonlyMap<string, BaseNode>,
  after: ReadonlyMap<string, BaseNode>,
  attributedIds: ReadonlySet<string>,
  beforePrivacy?: ReadonlyMap<string, PostInsertEditNodeProjectionV1>,
  afterPrivacy?: ReadonlyMap<string, PostInsertEditNodeProjectionV1>,
  textContentChangedIds: ReadonlySet<string> = new Set(),
): PostInsertEditNodeChangeSummaryV1 {
  const nodeCounts = { added: 0, removed: 0, movedOrReparented: 0, changed: 0 };
  const categoryCounts = Object.fromEntries(
    POST_INSERT_EDIT_CATEGORIES.map((category) => [category, 0]),
  ) as Record<PostInsertEditCategoryV1, number>;
  for (const id of attributedIds) {
    const previous = before.get(id);
    const current = after.get(id);
    if (!previous && current) {
      nodeCounts.added += 1;
      continue;
    }
    if (previous && !current) {
      nodeCounts.removed += 1;
      continue;
    }
    if (!previous || !current) continue;
    const categories = changedCategories(
      previous,
      current,
      beforePrivacy?.get(id),
      afterPrivacy?.get(id),
      textContentChangedIds.has(id),
    );
    const moved = previous.parentId !== current.parentId;
    if (moved) nodeCounts.movedOrReparented += 1;
    if (categories.size > (moved && categories.has('layout') ? 1 : 0))
      nodeCounts.changed += 1;
    for (const category of categories) categoryCounts[category] += 1;
  }
  return deepFreeze({ nodeCounts, categoryCounts });
}
