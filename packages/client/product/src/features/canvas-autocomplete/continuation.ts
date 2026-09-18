import type { BaseNode } from '@repo/engine/nodes';
import type { EditIntent } from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import { nodeWorldAffine, type Affine2D } from '@repo/engine/geometry';
import {
  CONTINUATION_PROPERTIES,
  PROPERTY_LABELS,
  hasDrivenContinuationProperty,
  readContinuationProperty,
  type ContinuationProperty,
} from './properties';

export const CONTINUATION_ACTION_LABEL = 'Accept canvas continuation';
export const MAX_CONTINUATION_SIBLINGS = 64;
export const MAX_CONTINUATION_TARGETS = 32;

export interface ContinuationNode {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly type: BaseNode['type'];
  readonly values: Readonly<Record<ContinuationProperty, number | null>>;
  readonly signature: string;
  readonly eligible: readonly ContinuationProperty[];
  readonly world: Affine2D;
}

export interface ContinuationEdit {
  readonly node: ContinuationNode;
  readonly property: ContinuationProperty;
  readonly before: number;
  readonly after: number;
}

export interface CanvasContinuation {
  readonly kind?: 'update';
  readonly id: string;
  readonly pageId: string;
  readonly revision: string;
  readonly property: ContinuationProperty;
  readonly before: number;
  readonly after: number;
  readonly targetIds: readonly string[];
  readonly targets: readonly ContinuationNode[];
  readonly evidenceIds: readonly string[];
  readonly label: string;
  readonly context: string;
  readonly intents?: readonly EditIntent[];
  readonly explanation?: string;
  readonly description?: string;
  readonly selectionMode?: 'contextual';
  readonly previewWorld?: Affine2D;
}

export interface CanvasInsertion extends Pick<
  CanvasContinuation,
  | 'id'
  | 'pageId'
  | 'revision'
  | 'targetIds'
  | 'evidenceIds'
  | 'label'
  | 'context'
  | 'explanation'
  | 'description'
  | 'selectionMode'
> {
  readonly kind: 'insert';
  readonly dismissKey: string;
  /** Repeated Tab can extend this exact, already accepted spatial pattern. */
  readonly seriesAxis?: 'x' | 'y';
  /** Parent-first snapshots, shared by preview and commit. */
  readonly nodes: readonly BaseNode[];
}

export interface CanvasStyleSuggestion extends Omit<
  CanvasContinuation,
  'kind' | 'property' | 'before' | 'after' | 'intents'
> {
  readonly kind: 'style';
  readonly property: `style:${string}`;
  readonly before: string;
  readonly after: string;
  readonly intents: readonly EditIntent[];
  readonly preview: LocalSceneComponentPatch;
}

export type CanvasSuggestion =
  | CanvasContinuation
  | CanvasInsertion
  | CanvasStyleSuggestion;

export function suggestionDismissKeys(
  candidate: CanvasSuggestion,
): readonly string[] {
  return candidate.kind === 'insert'
    ? [candidate.dismissKey]
    : candidate.targetIds.map(
        (id) => `${id}:${candidate.property}:${candidate.after}`,
      );
}

export function continuationNode(
  graph: SceneGraphLike,
  node: BaseNode,
): ContinuationNode | null {
  if (node.type === 'slice') return null;
  const family = [node, ...graph.getAncestors(node.id)];
  if (
    family.some(
      ({ components: c }) =>
        !c.appearance.visible ||
        c.appearance.locked ||
        c.instance ||
        c.componentSet ||
        c.componentVariant ||
        c.componentLayer,
    )
  )
    return null;
  const values = {
    width: readContinuationProperty(node, 'width'),
    height: readContinuationProperty(node, 'height'),
    opacity: readContinuationProperty(node, 'opacity'),
    cornerRadius: readContinuationProperty(node, 'cornerRadius'),
    cornerSmoothing: readContinuationProperty(node, 'cornerSmoothing'),
    x: readContinuationProperty(node, 'x'),
    y: readContinuationProperty(node, 'y'),
  };
  const parent = graph.getParent(node.id);
  const geometryOwned = Boolean(
    parent?.components.children?.layout ||
    node.components.children?.layout ||
    graph.getChildIds(node.id).length ||
    node.components.layoutChild?.sizingAlongPrimary === 'fill' ||
    node.components.layoutChild?.sizingAlongCross === 'fill',
  );
  const eligible = CONTINUATION_PROPERTIES.filter(
    (property) =>
      values[property] !== null &&
      !hasDrivenContinuationProperty(node, property) &&
      (!['x', 'y'].includes(property) ||
        !parent?.components.children?.layout) &&
      (!(property === 'width' || property === 'height') || !geometryOwned),
  );
  const { transform, appearance, fills, strokes, effects } = node.components;
  if (
    (fills?.fills.length ?? 0) +
      (strokes?.strokes.length ?? 0) +
      (effects?.effects.length ?? 0) >
    16
  )
    return null;
  const signature = JSON.stringify(
    {
      type: node.type,
      parentId: node.parentId,
      rotation: transform.rotation,
      skew: transform.skew ?? 0,
      flipHorizontal: transform.flipHorizontal ?? false,
      blendMode: appearance.blendMode,
      fills,
      strokes,
      effects,
      children: graph.getChildIds(node.id).length,
    },
    (key, value: unknown) => (key === 'referenceId' ? undefined : value),
  );
  return Object.freeze({
    id: node.id,
    name: node.name.slice(0, 120),
    parentId: node.parentId,
    type: node.type,
    values: Object.freeze(values),
    signature,
    eligible: Object.freeze(eligible),
    world: nodeWorldAffine(graph, node.id),
  });
}

export function captureContinuationNeighborhood(
  graph: SceneGraphLike,
  selectedIds: readonly string[],
): readonly ContinuationNode[] {
  if (selectedIds.length !== 1) return [];
  const anchor = graph.getNode(selectedIds[0]!);
  if (!anchor) return [];
  const siblings = graph.getChildIds(anchor.parentId);
  if (siblings.length > MAX_CONTINUATION_SIBLINGS) return [];
  return siblings.flatMap((id) => {
    const node = graph.getNode(id);
    const captured = node && continuationNode(graph, node);
    return captured ? [captured] : [];
  });
}

export function detectContinuationEdit(
  before: readonly ContinuationNode[],
  after: readonly ContinuationNode[],
  selectedId: string,
): ContinuationEdit | null {
  if (before.length !== after.length) return null;
  const edits: ContinuationEdit[] = [];
  for (let index = 0; index < before.length; index++) {
    const previous = before[index]!;
    const current = after[index];
    if (
      !current ||
      current.id !== previous.id ||
      current.signature !== previous.signature ||
      JSON.stringify(current.world) !== JSON.stringify(previous.world)
    )
      return null;
    for (const property of CONTINUATION_PROPERTIES) {
      if (previous.values[property] === current.values[property]) continue;
      if (
        current.id !== selectedId ||
        !previous.eligible.includes(property) ||
        !current.eligible.includes(property)
      )
        return null;
      const from = previous.values[property];
      const to = current.values[property];
      if (from === null || to === null) return null;
      edits.push({ node: previous, property, before: from, after: to });
    }
  }
  return edits.length === 1 ? edits[0]! : null;
}

function matchesOtherProperties(
  a: ContinuationNode,
  b: ContinuationNode,
  property: ContinuationProperty,
): boolean {
  return (
    a.signature === b.signature &&
    CONTINUATION_PROPERTIES.every(
      (key) =>
        key === 'x' ||
        key === 'y' ||
        key === property ||
        a.values[key] === b.values[key],
    )
  );
}

/** Complete the same authored scalar change on untouched, equivalent siblings. */
export function proposeCanvasContinuation(input: {
  readonly pageId: string;
  readonly revision: string;
  readonly history: readonly ContinuationEdit[];
  readonly nodes: readonly ContinuationNode[];
}): CanvasContinuation | null {
  const latest = input.history.at(-1);
  const previous = input.history.at(-2);
  if (
    !latest ||
    !previous ||
    latest.node.id === previous.node.id ||
    latest.property !== previous.property ||
    latest.before !== previous.before ||
    latest.after !== previous.after ||
    !matchesOtherProperties(latest.node, previous.node, latest.property)
  )
    return null;
  const evidenceIds = [previous.node.id, latest.node.id];
  const targets = input.nodes.filter(
    (node) =>
      !evidenceIds.includes(node.id) &&
      node.eligible.includes(latest.property) &&
      node.values[latest.property] === latest.before &&
      matchesOtherProperties(node, latest.node, latest.property),
  );
  if (targets.length === 0 || targets.length > MAX_CONTINUATION_TARGETS)
    return null;
  const propertyName = PROPERTY_LABELS[latest.property];
  const label = `Set ${propertyName} to ${latest.after} on ${targets.length} matching ${targets.length === 1 ? 'element' : 'elements'}`;
  return Object.freeze({
    id: 'repeat_property',
    pageId: input.pageId,
    revision: input.revision,
    property: latest.property,
    before: latest.before,
    after: latest.after,
    targetIds: Object.freeze(targets.map((node) => node.id)),
    targets: Object.freeze(targets),
    evidenceIds: Object.freeze(evidenceIds),
    label,
    context: JSON.stringify({
      task: 'Finish a clearly started repetitive canvas edit, without a text instruction.',
      recentEdits: [previous, latest].map((edit) => ({
        element: edit.node.name,
        type: edit.node.type,
        property: edit.property,
        before: edit.before,
        after: edit.after,
      })),
      remaining: targets.map((node) => ({
        element: node.name,
        type: node.type,
        currentValue: node.values[latest.property],
      })),
      facts: [
        'Same parent, shape and other supported scalar properties',
        'Geometry and eligibility were checked locally',
      ],
    }),
  });
}
