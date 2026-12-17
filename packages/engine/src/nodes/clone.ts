import type { BaseNode, NodeComponents } from './types';
import { isProgramEffect, type Paint } from '@repo/paint';
import {
  cloneCanonicalJson,
  cloneCornerValue,
  cloneSideValue,
  generateId,
} from '@repo/shared';
import * as Y from 'yjs';
import { copyTextDocFragmentInto } from './text/textDocFragment';
import { cloneBehaviorParam } from './behavior';
import { clonePrototypeComponent } from './prototype';
import {
  createCloneIdentityContext,
  type CloneIdentityContext,
  type CloneMode,
  type ComponentLayerIdentityScope,
} from './cloneMode';

export function clonePaint(paint: Paint): Paint {
  if (paint.type === 'solid') {
    return { type: 'solid', color: { ...paint.color } };
  }
  if (paint.type === 'image') {
    return {
      ...paint,
      ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
      ...(paint.cropTransform
        ? { cropTransform: [...paint.cropTransform] }
        : {}),
    };
  }
  if (paint.type === 'program') {
    return { ...paint, inputs: cloneCanonicalJson(paint.inputs) };
  }
  return {
    ...paint,
    stops: paint.stops.map((s) => ({ ...s, color: { ...s.color } })),
    // The 2×3 gradient transform is a fixed-length tuple: copy it by value so
    // a clone never shares the source array (mutating one wouldn't leak).
    ...(paint.transform
      ? { transform: [...paint.transform] as typeof paint.transform }
      : {}),
  } as Paint;
}

/** Clone one node with an explicit component-identity relationship. */
export function cloneNode(node: BaseNode, mode: CloneMode): BaseNode {
  return cloneNodes([node], mode, () => node.id)[0]!;
}

/**
 * Capture an isolated read of a set of nodes at their existing identities.
 * One private document holds the snapshot's rich-text fragments. Every body
 * can be edited in the snapshot without reaching the source document.
 */
export function cloneNodeSnapshot(nodes: readonly BaseNode[]): BaseNode[] {
  const identity = createCloneIdentityContext('variant');
  return nodes.map((node) => cloneNodeWithIdentity(node, identity, node.id));
}

/**
 * The private document one clone operation's rich-text bodies are copied
 * into. A document per body costs a Y.Doc (and its random ids) per text
 * node, which dominated copying thousands of them; bodies sharing one stay
 * independent fragments.
 */
const cloneTextDocuments = new WeakMap<CloneIdentityContext, Y.Doc>();

function copyTextBody(
  identity: CloneIdentityContext,
  source: Y.XmlFragment,
): Y.XmlFragment {
  let document = cloneTextDocuments.get(identity);
  if (!document) {
    document = new Y.Doc();
    cloneTextDocuments.set(identity, document);
  }
  return copyTextDocFragmentInto(
    document.getXmlFragment(String(document.share.size)),
    source,
  );
}

/**
 * Clone a related node batch through one shared identity context.
 *
 * `componentLayerScope` identifies the owning component family for each node;
 * ids from different families must never be conflated merely because their
 * persisted string happens to match.
 */
export function cloneNodes(
  nodes: readonly BaseNode[],
  mode: CloneMode,
  componentLayerScope: (node: BaseNode) => ComponentLayerIdentityScope,
): BaseNode[] {
  return cloneNodesWithIdentity(
    nodes,
    createCloneIdentityContext(mode),
    componentLayerScope,
  );
}

/**
 * Clone a batch through a caller-owned identity context, so several subtrees
 * copied together agree on what each logical layer became. The mode lives in
 * the context, so it is not taken again here.
 */
export function cloneNodesWithIdentity(
  nodes: readonly BaseNode[],
  identity: CloneIdentityContext,
  componentLayerScope: (node: BaseNode) => ComponentLayerIdentityScope,
): BaseNode[] {
  return nodes.map((node) =>
    cloneNodeWithIdentity(node, identity, componentLayerScope(node)),
  );
}

function cloneNodeWithIdentity(
  node: BaseNode,
  identity: CloneIdentityContext,
  componentLayerScope: ComponentLayerIdentityScope,
): BaseNode {
  const c = node.components;
  const components: NodeComponents = {
    transform: { ...c.transform },
    appearance: { ...c.appearance },
  };

  if (c.fills) {
    components.fills = {
      fills: c.fills.fills.map((f) => ({ ...f, paint: clonePaint(f.paint) })),
    };
  }
  if (c.strokes) {
    components.strokes = {
      strokes: c.strokes.strokes.map((s) => ({
        ...s,
        paint: clonePaint(s.paint),
        // Deep-copy the weight: a shared per-side `values` reference would let a
        // clone's edge edit leak into the source stroke (and vice versa).
        weight: cloneSideValue(s.weight),
        // Copy the dash array by value: a shared reference would let a clone's
        // edits leak into the source stroke (and vice versa).
        ...(s.dashPattern ? { dashPattern: [...s.dashPattern] } : {}),
      })),
    };
  }
  if (c.cornerRadius) {
    components.cornerRadius = {
      cornerRadius: cloneCornerValue(c.cornerRadius.cornerRadius),
    };
  }
  if (c.cornerSmoothing) {
    components.cornerSmoothing = { ...c.cornerSmoothing };
  }
  if (c.children) {
    // Container layout state contains nested physical-axis records (sizing,
    // alignment, distribution, padding, counter-axis memory). Prepared clones
    // may live outside Yjs before insertion, so a shallow copy would let edits
    // to that detached snapshot mutate the source shadow.
    components.children = cloneCanonicalJson(c.children);
  }
  if (c.text) {
    // A text component's `doc` is a Y.XmlFragment. It can't be structuredClone'd
    // or shared by reference (a Y type has exactly one parent), so it deep-clones
    // through the shared PM-JSON round-trip.
    components.text = { ...c.text, doc: copyTextBody(identity, c.text.doc) };
  }
  if (c.points) {
    components.points = {
      points: c.points.points.map((p) => [...p] as [number, number]),
    };
  }
  if (c.endpoints) {
    components.endpoints = { ...c.endpoints };
  }
  if (c.image) {
    components.image = {
      ...c.image,
      // Deep-copy the nested value objects so a clone can never share (and
      // then mutate) the source's adjustment object / crop tuple.
      ...(c.image.adjustments
        ? { adjustments: { ...c.image.adjustments } }
        : {}),
      ...(c.image.cropTransform
        ? {
            cropTransform: [...c.image.cropTransform] as [
              number,
              number,
              number,
              number,
              number,
              number,
            ],
          }
        : {}),
    };
  }
  if (c.effects) {
    components.effects = {
      effects: c.effects.effects.map((e) =>
        isProgramEffect(e)
          ? { ...e, inputs: cloneCanonicalJson(e.inputs) }
          : {
              ...e,
              color: e.color
                ? typeof e.color === 'string'
                  ? e.color
                  : { ...e.color }
                : undefined,
              offset: e.offset ? { ...e.offset } : undefined,
            },
      ),
    };
  }
  if (c.radialShape) {
    // Flat scalar bag ({ pointCount, innerRatio? }): shallow copy is a full
    // clone; the derived contour is never stored, so there's nothing deeper.
    components.radialShape = { ...c.radialShape };
  }
  if (c.path) {
    components.path = {
      subPaths: c.path.subPaths.map((sp) => ({
        ...sp,
        vertices: sp.vertices.map((v) => ({
          ...v,
          handleIn: v.handleIn ? { ...v.handleIn } : null,
          handleOut: v.handleOut ? { ...v.handleOut } : null,
        })),
      })),
      fillRule: c.path.fillRule,
    };
  }
  if (c.exportSettings) {
    // Flat data-carrier: each setting is a shallow object, so map+spread is a
    // full deep clone (distinct array, distinct entries).
    components.exportSettings = {
      settings: c.exportSettings.settings.map((s) => ({ ...s })),
    };
  }
  if (c.behavior) {
    // A genuine duplicate owns its entries, so each gets a fresh id. The
    // `navigate.frameId` target is a soft reference and is kept as-is; the
    // nested object is copied so the clone never shares it with the source.
    components.behavior = {
      entries: c.behavior.entries.map((e) => ({
        ...e,
        id: generateId(),
        ...(e.navigate ? { navigate: { ...e.navigate } } : {}),
        ...(e.params ? { params: e.params.map(cloneBehaviorParam) } : {}),
        ...(e.nodeRefs ? { nodeRefs: { ...e.nodeRefs } } : {}),
      })),
    };
  }
  if (c.prototype) {
    // Like behavior: a duplicate owns its interactions, so each gets a fresh
    // id. A target `frameId` is a soft reference and is kept; a forest copy
    // remaps the targets copied with it (`rewriteDuplicateNodeReferences`).
    const copy = clonePrototypeComponent(c.prototype);
    components.prototype = {
      ...copy,
      interactions: copy.interactions.map((interaction) => ({
        ...interaction,
        id: generateId(),
      })),
    };
  }
  if (c.componentSet) {
    components.componentSet = {
      ...c.componentSet,
      variantAxes: c.componentSet.variantAxes.map((axis) => ({
        ...axis,
        values: [...axis.values],
      })),
    };
  }
  if (c.componentVariant) {
    components.componentVariant = {
      coordinates: { ...c.componentVariant.coordinates },
    };
  }
  if (c.componentLayer) {
    components.componentLayer = {
      id: identity.componentLayerId(componentLayerScope, c.componentLayer.id),
    };
  }
  if (c.instance) {
    components.instance = { ...c.instance };
  }
  if (c.instanceOverrides) {
    components.instanceOverrides = {
      properties: cloneCanonicalJson(c.instanceOverrides.properties),
    };
  }
  if (c.componentPropertyDefs) {
    // Each def is flat apart from the optional preferred-values array.
    components.componentPropertyDefs = {
      definitions: c.componentPropertyDefs.definitions.map((d) => ({
        ...d,
        ...(d.preferredValues
          ? { preferredValues: [...d.preferredValues] }
          : {}),
      })),
    };
  }
  if (c.componentPropertyRefs) {
    // Flat scalar refs: shallow copy is a full clone.
    components.componentPropertyRefs = { ...c.componentPropertyRefs };
  }
  if (c.componentProperties) {
    // A flat def.id → value record: copy the record so the clone is independent.
    components.componentProperties = {
      values: { ...c.componentProperties.values },
    };
  }
  if (c.valueSources) {
    const clonedSources: Record<
      string,
      (typeof c.valueSources.sources)[string]
    > = {};
    for (const [key, src] of Object.entries(c.valueSources.sources)) {
      clonedSources[key] = {
        ...src,
        ...(src.modifier ? { modifier: { ...src.modifier } } : {}),
      };
    }
    components.valueSources = { sources: clonedSources };
  }
  if (c.themeOverrides) {
    components.themeOverrides = {
      overrides: { ...c.themeOverrides.overrides },
    };
  }
  if (c.layoutChild) {
    components.layoutChild = {
      ...c.layoutChild,
      sizing: { ...c.layoutChild.sizing },
      bounds: {
        horizontal: { ...c.layoutChild.bounds.horizontal },
        vertical: { ...c.layoutChild.bounds.vertical },
      },
    };
  }
  if (c.constraints) {
    // Flat two-axis constraint bag ({ horizontal, vertical }): shallow copy is a
    // full clone; a duplicated child keeps its pin/scale behaviour.
    components.constraints = { ...c.constraints };
  }
  if (c.layoutGrids) {
    // Grid array: each grid is a flat object whose only nested member is the
    // `color` RGBA, so spread-the-grid + copy-the-color is a full deep clone
    // (distinct array, distinct entries, distinct color objects).
    components.layoutGrids = {
      grids: c.layoutGrids.grids.map((g) => ({ ...g, color: { ...g.color } })),
    };
  }

  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}
