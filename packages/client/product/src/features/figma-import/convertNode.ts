/**
 * Figma layers to engine nodes: one node per layer, then the passes that need
 * every node of the import (instances, component identity and properties).
 */
import { jsonEqual } from '@repo/engine/compact';
import {
  encodeImageDataUrl,
  generateId,
  mapCornerValue,
  mapSideValue,
  uniformValue,
} from '@repo/shared';
import type {
  FigmaBlob,
  FigImages,
  FigmaNodeChange as NodeChange,
} from './parseFigFile';
import type { FigmaTreeNode } from './buildTree';
import { convertTransform } from './convertTransform';
import { convertEffects } from './convertEffects';
import {
  convertAppearance,
  convertCornerRadius,
  convertLayerFills,
  convertLayerStrokes,
  layerPaints,
} from './convertLayerStyle';
import {
  figImageSources,
  resolveLayerImage,
  resolvePaintImage,
  type ImageSources,
} from './convertImage';
import { convertText } from './convertText';
import { importFigmaAutoLayout } from './normalizeAutoLayout';
import { convertConstraints } from './convertConstraints';
import { convertLayoutGrids } from './convertLayoutGrids';
import { combinedShape } from './combinedShape';
import { convertVectorPath, type VectorPath } from './convertPath';
import { convertEndpoints } from './convertEndpoints';
import { convertExportSettings } from './convertExportSettings';
import { FigImportError } from './FigImportError';
import { convertInstanceOverrides } from './convertInstanceOverrides';
import { FigmaComponents, isInstance } from './figmaComponents';
import { instanceChangesOf, statesBoxes } from './instanceChanges';
import { KeptInstances, slotContent } from './keptInstances';
import { mapNodeType, resolveRadial } from './layerType';
import { scaleBox, scaleFactorOf } from './scaleLayer';
import { writeOutInstance } from './writeOutInstance';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import {
  resolveInstances,
  guidKey,
  instanceComponentGuid,
} from './resolveInstances';
import { establishImportedComponentIdentity } from './establishImportedComponentIdentity';
import {
  applyComponentPropertyRefs,
  applyComponentPropertyDefs,
  applyComponentPropertyAssignments,
} from './convertComponentProperties';
import type { PushWarning } from './importWarnings';
import {
  createNode,
  getParentingConfig,
  parseTransformGeometry,
  type BaseNode,
  type PathComponent,
} from '@repo/engine/nodes';

// figma variables not yet imported

export interface ConvertResult {
  nodes: BaseNode[];
  rootIds: string[];
}

/**
 * Map every COMPONENT/SYMBOL guid in the document to its Figma tree node,
 * across ALL canvases: an INSTANCE can show a component of any page (e.g. of
 * Figma's hidden components page). The frames that hold an instance's slot
 * content are listed too, for the same reason.
 */
export function buildComponentLibrary(
  canvases: readonly FigmaTreeNode[],
): Map<string, FigmaTreeNode> {
  const lib = new Map<string, FigmaTreeNode>();
  const walk = (t: FigmaTreeNode): void => {
    if (t.type === 'COMPONENT' || t.type === 'SYMBOL' || t.node.isSlotContent) {
      const key = guidKey(t.node.guid);
      if (key && !lib.has(key)) lib.set(key, t);
    }
    for (const c of t.children) walk(c);
  };
  for (const canvas of canvases) for (const c of canvas.children) walk(c);
  return lib;
}

/**
 * Scale a freshly-flattened instance subtree so component-authored content fits
 * an instance that was resized. The engine doesn't scale a frame's children, so
 * the ratio is baked into every descendant's LOCAL transform + path geometry
 * (+ corner radii / stroke widths). No-op when the instance matches the
 * component size (the common case, e.g. a 24×24 icon used at 24×24).
 */
function scaleFlattenedSubtree(
  nodes: readonly BaseNode[],
  instanceSize: { x: number; y: number } | undefined,
  componentSize: { x: number; y: number } | undefined,
): void {
  if (
    !instanceSize ||
    !componentSize ||
    componentSize.x === 0 ||
    componentSize.y === 0
  )
    return;
  const sx = instanceSize.x / componentSize.x;
  const sy = instanceSize.y / componentSize.y;
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6) return;

  for (const node of nodes) {
    const t = node.components.transform;
    node.components.transform = {
      ...t,
      x: t.x * sx,
      y: t.y * sy,
      width: t.width * sx,
      height: t.height * sy,
    };

    const p = node.components.path;
    if (p) node.components.path = scalePath(p, sx, sy);

    const cr = node.components.cornerRadius;
    if (cr) {
      node.components.cornerRadius = {
        cornerRadius: mapCornerValue(cr.cornerRadius, (radius) => radius * sx),
      };
    }

    const st = node.components.strokes;
    if (st) {
      node.components.strokes = {
        strokes: st.strokes.map((s) => ({
          ...s,
          weight: mapSideValue(s.weight, (weight) => weight * sx),
        })),
      };
    }
  }
}

function scalePath(path: PathComponent, sx: number, sy: number): PathComponent {
  const scaled = (v: { x: number; y: number }) => ({
    x: v.x * sx,
    y: v.y * sy,
  });
  return {
    ...path,
    subPaths: path.subPaths.map((subPath) => ({
      ...subPath,
      vertices: subPath.vertices.map((v) => ({
        ...v,
        ...scaled(v),
        handleIn: v.handleIn && scaled(v.handleIn),
        handleOut: v.handleOut && scaled(v.handleOut),
      })),
    })),
  };
}

/** The contour of a copy is its component's where Figma resolved none for it,
 *  and then it takes the size of the copy. */
function copiedPath(
  { node, copyOf }: FigmaTreeNode,
  { path, geometrySource, fitsLayer }: VectorPath,
): PathComponent {
  const contour =
    geometrySource === 'outline' ? 'strokeGeometry' : 'fillGeometry';
  const from = copyOf?.node;
  // A line has the size of its layer already.
  const fits = fitsLayer || geometrySource === 'line';
  if (!from || fits || node[contour] !== from[contour]) return path;
  const ratio = (size: number | undefined, before: number | undefined) =>
    size && before ? size / before : 1;
  const sx = ratio(node.size?.x, from.size?.x);
  const sy = ratio(node.size?.y, from.size?.y);
  return sx === 1 && sy === 1 ? path : scalePath(path, sx, sy);
}

/** Whether a copy stands elsewhere, or in another size, than its component's
 *  layer. */
function isPlacedAnew({ node, copyOf }: FigmaTreeNode): boolean {
  return (
    copyOf !== undefined &&
    !(
      jsonEqual(node.size, copyOf.node.size) &&
      jsonEqual(node.transform, copyOf.node.transform)
    )
  );
}

/** One import on its way: every canvas adds to the same maps, because an
 *  instance can show a component of any page. */
interface Conversion {
  readonly blobs: FigmaBlob[];
  readonly images: ImageSources;
  readonly push: PushWarning;
  readonly components: FigmaComponents;
  readonly instances: Pick<KeptInstances, 'isKept'>;
  /** Children before their parents, canvas after canvas. */
  readonly nodes: BaseNode[];
  readonly guidMap: Map<string, string>;
  readonly ncMap: Map<string, NodeChange>;
  readonly nodeOf: Map<FigmaTreeNode, BaseNode>;
  readonly copiesIn: Map<string, Map<FigmaTreeNode, BaseNode>>;
  readonly strokeOnly: Map<string, 'line' | 'outline'>;
  readonly kept: [FigmaTreeNode, BaseNode][];
  /** How many more layers may come. Components showing one another multiply, so a
   *  few hundred bytes can ask for billions; the largest page seen in a real
   *  file has half a million. */
  readonly budget: { layersLeft: number };
}
const MAX_LAYERS = 5_000_000;

/** Where a layer is imported. */
interface Placement {
  readonly parentId: string | null;
  readonly parentFigmaType: string | null;
  readonly worldOffset: { readonly x: number; readonly y: number };
  /** The components and slot contents written out around the layer. */
  readonly writtenOut: ReadonlySet<string>;
  /** The slots filled by the instance whose component this layer is in. */
  readonly slotFills: ReadonlyMap<string | null, SlotFill>;
  /** The layers the written-out instance around this one shows. */
  readonly copies?: Map<FigmaTreeNode, BaseNode>;
}

/** What an instance puts in one slot of its component. */
interface SlotFill {
  /** Undefined when the file lacks the content, or the content holds itself. */
  readonly content: FigmaTreeNode | undefined;
  readonly writtenOut: ReadonlySet<string>;
  filled: boolean;
}

const NO_SLOT_FILLS: ReadonlyMap<string | null, SlotFill> = new Map();

const CANVAS: Placement = {
  parentId: null,
  parentFigmaType: null,
  worldOffset: { x: 0, y: 0 },
  writtenOut: new Set(),
  slotFills: NO_SLOT_FILLS,
};

/** The slots an instance fills, by the guid of the slot property. */
function slotFillsOf(
  nc: NodeChange,
  components: FigmaComponents,
  writtenOut: ReadonlySet<string>,
): ReadonlyMap<string | null, SlotFill> {
  const fills = new Map<string | null, SlotFill>();
  for (const assignment of nc.componentPropAssignments ?? []) {
    const defKey = guidKey(assignment.defID);
    if (!defKey || assignment.varValue?.dataType !== 'SLOT_CONTENT_ID')
      continue;
    const content = slotContent(assignment);
    const key = guidKey(content) ?? '';
    fills.set(defKey, {
      content: writtenOut.has(key) ? undefined : components.get(content),
      writtenOut: new Set(writtenOut).add(key),
      filled: false,
    });
  }
  return fills;
}

/** The guid of the slot property that makes this frame a slot. */
function slotDefKey(nc: NodeChange): string | null {
  const entry = nc.parameterConsumptionMap?.entries?.find(
    ({ variableField }) => variableField === 'SLOT_CONTENT_ID',
  );
  return guidKey(entry?.variableData?.value?.propRefValue?.defId);
}

function processNode(
  conversion: Conversion,
  treeNode: FigmaTreeNode,
  placement: Placement,
): BaseNode | null {
  if (conversion.budget.layersLeft-- <= 0)
    throw new FigImportError(
      'limit-exceeded',
      'The design has too many layers',
    );
  const { blobs, images, push, components, nodes } = conversion;
  const { parentId, parentFigmaType, worldOffset } = placement;
  const nc = treeNode.node;
  const nodeType = mapNodeType(treeNode);
  if (!nodeType) {
    // CONNECTOR / NONE, or any type with no engine equivalent: the whole layer
    // (and its subtree) is skipped. Surface it instead of dropping silently.
    push(
      'Layer type',
      `"${nc.name ?? treeNode.type}" (${treeNode.type}) isn't a supported layer type and was skipped`,
    );
    return null;
  }

  const transform = convertTransform(nc.transform, nc.size);
  // Real .fig files can contain empty boolean results with NaN geometry. Keep
  // the engine's geometry contract, but report the lost layer instead of
  // aborting the entire document. Children cannot be placed without a valid
  // parent transform, so the same warning covers the skipped subtree.
  if (!parseTransformGeometry(transform, 'complete').ok) {
    push(
      'Geometry',
      `"${nc.name ?? treeNode.type}" has invalid position or size; the layer and its children were skipped`,
    );
    return null;
  }
  const node = createNode(nodeType, { transform });
  // Exact, as the boxes of an instance that stays one: a thin line at the edge
  // of its component must not be rounded out of it.
  if (isPlacedAnew(treeNode))
    node.components.transform = { ...node.components.transform, ...transform };

  // Override id and set metadata
  node.id = generateId();
  node.name = nc.name ?? nodeType;

  // Node-scoped warning pusher: attaches this node's id to every loss recorded
  // by the per-component converters below.
  const pushForNode: PushWarning = (feature, reason) =>
    push(feature, reason, node.id);

  if (nc.mask === true)
    pushForNode(
      'Mask',
      'Masks are not supported: the mask was imported as an ordinary layer',
    );

  // Radial parametric shapes (polygon / star): preserve the params as an
  // editable `radialShape` (the contour is DERIVED, never stored), or surface
  // the loss when the shape fell back to a static path (never-silent). Same pure
  // `resolveRadial` mapNodeType used to pick the node type: no drift.
  const radial = resolveRadial(treeNode.type, nc);
  if (radial?.kind === 'parametric') {
    node.components.radialShape = radial.params;
  } else if (
    radial?.kind === 'static-path' &&
    radial.feature &&
    radial.reason
  ) {
    pushForNode(radial.feature, radial.reason);
  }

  // A box-less pass-through container (the engine 'group'): it has no paintable
  // box of its own, so it carries ONLY its children + effects; fill / stroke /
  // clip / corner are dropped (never-silent below). Read from the dedicated
  // node-TYPE `boxless` flag, NOT `nodeType === 'group'` (data-driven: a future
  // box-less container inherits the behavior) and NOT `autoFitsToChildren`
  // (box-less and auto-fit are independent axes: a container could auto-fit yet
  // own a paintable box). The `componentSet` marker (a frame, not box-less) is
  // applied LATER in this function, so a componentSet frame keeps its box here.
  const isBoxlessContainer = getParentingConfig(node).boxless;

  // Promote node to document root with absolute world coords.
  function promoteToRoot(): void {
    node.parentId = null;
    node.components.transform = {
      ...node.components.transform,
      x: transform.x + worldOffset.x,
      y: transform.y + worldOffset.y,
    };
  }

  // Slice must live at the document root: promote out of any Figma parent and
  // convert its local transform to absolute world coords using the accumulated
  // parent offset. Other node types keep their parent-relative position.
  if (nodeType === 'slice') {
    promoteToRoot();
  } else if (nodeType === 'section') {
    if (parentFigmaType === 'SECTION') {
      // Nested section: keep inside its section parent with parent-relative transform.
      node.parentId = parentId;
    } else {
      // Section inside a non-section Figma parent: promote to root with absolute coords.
      promoteToRoot();
    }
  } else {
    node.parentId = parentId;
  }

  conversion.ncMap.set(node.id, nc);
  conversion.nodeOf.set(treeNode, node);
  if (treeNode.copyOf) placement.copies?.set(treeNode.copyOf, node);
  const ownKey = guidKey(nc.guid);
  if (ownKey) conversion.guidMap.set(ownKey, node.id);

  node.components.appearance = convertAppearance(nc, pushForNode);

  // Fills: frames use backgroundPaints, other shapes use fillPaints. A box-less
  // container (group) never carries a fill: Figma groups can't hold box paint,
  // but if one somehow arrives we DROP it with a never-silent warning instead of
  // swallowing it.
  if (isBoxlessContainer) {
    if (nc.fillPaints?.length || nc.backgroundPaints?.length) {
      pushForNode(
        'Group fill',
        'a group carried a fill (a group has no box): dropped',
      );
    }
  } else if (nodeType !== 'image' && nodeType !== 'line') {
    const paints = layerPaints(nc, nodeType);
    const fills =
      nodeType === 'text' && paints === undefined
        ? (node.components.fills?.fills ?? [])
        : convertLayerFills(paints, images, pushForNode);
    if (fills.length > 0 || node.components.fills) {
      node.components.fills = { fills };
    }
  }

  // Strokes. Preserve authored stroke paints even when this node type has no
  // strokes component by default, so imports do not silently lose source data.
  // A box-less container (group) has no box to stroke: drop + warn if present.
  if (isBoxlessContainer) {
    if (nc.strokePaints?.length) {
      pushForNode(
        'Group stroke',
        'a group carried a stroke (a group has no box): dropped',
      );
    }
  } else {
    const strokes = convertLayerStrokes(nc, pushForNode);
    if (node.components.strokes || strokes.length > 0) {
      node.components.strokes = { strokes };
    }
  }

  // Corner radius (rect, frame, image). An ELLIPSE with an image fill imports as
  // a rectangular `image` node (the engine has no elliptical image clip), so give
  // it a full corner radius, half the shorter side, to read as a circle/pill
  // instead of a square (avatar photos). Every other type uses its authored radius.
  if (node.components.cornerRadius) {
    const ellipseImage = nodeType === 'image' && treeNode.type === 'ELLIPSE';
    node.components.cornerRadius = {
      cornerRadius: ellipseImage
        ? uniformValue(Math.min(transform.width, transform.height) / 2)
        : convertCornerRadius(nc),
    };
  }

  // Corner smoothing
  if (node.components.cornerSmoothing) {
    node.components.cornerSmoothing = {
      cornerSmoothing: nc.cornerSmoothing ?? 0,
    };
  }

  // Attach effects whenever Figma carries them, even if this node type has no
  // effects component by default. Otherwise an authored shadow is lost.
  {
    const effects = convertEffects(nc.effects, pushForNode);
    if (node.components.effects || effects.length > 0) {
      node.components.effects = { effects };
    }
  }

  // Text
  if (nodeType === 'text') {
    node.components.text = convertText(nc, pushForNode, (paint) =>
      resolvePaintImage(paint, images, pushForNode),
    );
  }

  // Image
  if (nodeType === 'image') {
    const resolved = resolveLayerImage(nc, images, pushForNode);
    if (resolved) {
      node.components.image = resolved;
    }
  }

  // Path geometry: decode the flattened command stream from the referenced
  // blob (covers VECTOR icons, stroke-only outline icons, and pre-flattened
  // boolean ops).
  if (nodeType === 'path') {
    let drawn = convertVectorPath(nc, blobs);
    if (drawn.geometrySource === 'none' && treeNode.children.length > 0)
      drawn = combinedShape(
        nc.booleanOperation,
        treeNode.children
          .filter((child) => child.node.visible !== false)
          .map((child) => convertApart(conversion, child, placement)),
      );
    const { geometrySource } = drawn;
    const path = copiedPath(treeNode, drawn);
    node.components.path = path;
    if (geometrySource === 'none' && path.subPaths.length === 0) {
      pushForNode(
        'Vector geometry',
        `The ${treeNode.type.toLowerCase()} shape had no decodable path geometry and imported empty`,
      );
    }
    if (geometrySource === 'line') {
      // Figma fills nothing of it, whatever its fills say.
      node.components.fills = { fills: [] };
      conversion.strokeOnly.set(node.id, 'line');
    }
    // An open line has no inside to keep its stroke in.
    if (geometrySource === 'line' || geometrySource === 'fill-and-line')
      node.components.strokes = {
        strokes: (node.components.strokes?.strokes ?? []).map((stroke) => ({
          ...stroke,
          position: 'center',
        })),
      };
    if (geometrySource === 'outline') {
      // strokeGeometry is an already-outlined region: paint it with the stroke
      // color as a fill, and drop the stroke so the outline isn't re-stroked.
      node.components.fills = {
        fills: convertLayerFills(nc.strokePaints, images, pushForNode),
      };
      if (node.components.strokes) node.components.strokes = { strokes: [] };
      conversion.strokeOnly.set(node.id, 'outline');
    }
  }

  // Arrowheads (arrow nodes: mapNodeType promotes LINE to 'arrow' when there
  // is anything to render).
  if (nodeType === 'arrow') {
    const endpoints = convertEndpoints(nc, pushForNode);
    if (endpoints) {
      node.components.endpoints = endpoints;
    }
  }

  // Export settings: attach on ANY node type (a designer can mark any layer
  // for export). Data-only: never rendered; backs the future export panel.
  const exportSettings = convertExportSettings(nc, pushForNode);
  if (exportSettings.length > 0) {
    node.components.exportSettings = { settings: exportSettings };
  }

  // Explicit component roles. INSTANCE is resolved in Pass 2.
  const figmaType = treeNode.type;
  if (figmaType === 'COMPONENT_SET') {
    node.components.componentSet = { defaultVariantId: '', variantAxes: [] }; // filled by Pass 3
  }
  if (figmaType === 'COMPONENT' || figmaType === 'SYMBOL') {
    node.components.componentVariant = { coordinates: {} };
  }
  // An instance stays one where the engine can show it (see `KeptInstances`).
  // Otherwise its content becomes layers of its own; `writtenOut` ends a
  // component that holds itself. An instance whose component is not in the file
  // keeps an empty reference, so the missing content still shows as something.
  let childrenTree: readonly FigmaTreeNode[] = treeNode.children;
  let inside: Pick<Placement, 'writtenOut' | 'slotFills' | 'copies'> =
    placement;
  const ownSlotFills = slotFillsOf(nc, components, placement.writtenOut);
  let componentSize: NodeChange['size'];
  const isWrittenOut =
    isInstance(treeNode) && !conversion.instances.isKept(treeNode);
  if (isInstance(treeNode)) {
    const component = components.get(instanceComponentGuid(nc));
    const key = guidKey(instanceComponentGuid(nc)) ?? '';
    if (isWrittenOut && component && !placement.writtenOut.has(key)) {
      childrenTree = writeOutInstance(components, treeNode);
      // Auto layout places its content by itself.
      if ((component.node.stackMode ?? 'NONE') === 'NONE')
        componentSize = scaleBox(component.node, scaleFactorOf(nc)).size;
      const copies = new Map<FigmaTreeNode, BaseNode>();
      conversion.copiesIn.set(node.id, copies);
      inside = {
        writtenOut: new Set(placement.writtenOut).add(key),
        slotFills: ownSlotFills,
        copies,
      };
    } else {
      // `resolveInstances` fills in the ids.
      node.components.instance = { componentSetId: '', variantId: '' };
      if (!isWrittenOut) conversion.kept.push([treeNode, node]);
    }
  }

  // Frame-like: recurse children. Each child's parentId is set inside
  // processNode; the scene graph resolves the child list from parent links,
  // so we only need to record clipContent + layout on the parent.
  if (node.components.children) {
    const childOffset = {
      x: worldOffset.x + transform.x,
      y: worldOffset.y + transform.y,
    };
    const firstInside = nodes.length;
    const directChildren: BaseNode[] = [];
    for (const child of childrenTree) {
      const fill = inside.slotFills.get(slotDefKey(child.node));
      const imported = processNode(conversion, fill?.content ?? child, {
        ...(fill?.content
          ? { writtenOut: fill.writtenOut, slotFills: NO_SLOT_FILLS }
          : inside),
        parentId: node.id,
        parentFigmaType: figmaType,
        worldOffset: childOffset,
      });
      if (imported?.parentId === node.id) directChildren.push(imported);
      if (fill?.content) fill.filled = true;
    }
    // Without the layout Figma resolved for a resized instance, its content is
    // stretched with it. A filled slot gives the instance its own size.
    if (
      componentSize &&
      ![...ownSlotFills.values()].some(({ filled }) => filled) &&
      !statesBoxes(instanceChangesOf(treeNode))
    )
      scaleFlattenedSubtree(nodes.slice(firstInside), nc.size, componentSize);

    if (isBoxlessContainer) {
      // A group keeps its default box-less children bag (clipContent: false, no
      // auto-layout, no grids). Figma groups don't clip or host layout; if this
      // one requested clipping (a mask) we DROP it: never-silent.
      if (nc.frameMaskDisabled === false) {
        pushForNode(
          'Group clip',
          'a group requested clipping (a group never clips): dropped',
        );
      }
    } else {
      const normalizedLayout = importFigmaAutoLayout(
        {
          kind: 'figma-source',
          nodeChange: nc,
          children: directChildren,
          sourceByNodeId: conversion.ncMap,
        },
        pushForNode,
      );
      const directChildrenById = new Map(
        directChildren.map((child) => [child.id, child] as const),
      );
      for (const [childId, patch] of normalizedLayout?.childLayoutPatches ??
        []) {
        const child = directChildrenById.get(childId);
        if (child) child.components.layoutChild = patch;
      }
      node.components.children = {
        clipContent: nc.frameMaskDisabled !== true,
        flexLayout: normalizedLayout?.flexLayout ?? null,
      };

      // Layout grids (columns / rows / grid overlay): frame-only. Unmappable grid
      // patterns are dropped with a lossy-report entry; `null` when the frame has none.
      const layoutGrids = convertLayoutGrids(nc, pushForNode);
      if (layoutGrids) {
        node.components.layoutGrids = layoutGrids;
      }
    }
  }

  for (const { filled } of ownSlotFills.values()) {
    if (!filled)
      pushForNode(
        'Component property',
        `A slot override in "${node.name}" was dropped`,
      );
  }

  // Constraints (pin/scale relative to the containing frame). Unknown enums →
  // lossy-report, never silent. `null` for the default MIN/MIN (no component).
  const constraints = convertConstraints(nc, pushForNode);
  if (constraints) {
    node.components.constraints = constraints;
  }

  // Standalone COMPONENT/SYMBOL: wrap in synthetic ComponentSet so engine
  // invariant ("every variant lives inside a Set") holds.
  const isStandaloneComponent =
    (figmaType === 'COMPONENT' || figmaType === 'SYMBOL') &&
    parentFigmaType !== 'COMPONENT_SET';

  nodes.push(node);
  if (!isStandaloneComponent) return node;
  const synthetic = wrapVariantInComponentSet(node);
  synthetic.name = node.name;
  nodes.push(synthetic);
  return synthetic;
}

/** A layer and everything in it as plain layers of no page, for their shape. */
function convertApart(
  conversion: Conversion,
  layer: FigmaTreeNode,
  { writtenOut, slotFills }: Placement,
): readonly BaseNode[] {
  const nodes: BaseNode[] = [];
  processNode(
    {
      ...conversion,
      push: () => {},
      instances: { isKept: () => false },
      nodes,
      guidMap: new Map(),
      ncMap: new Map(),
      nodeOf: new Map(),
      copiesIn: new Map(),
      strokeOnly: new Map(),
      kept: [],
    },
    layer,
    { ...CANVAS, writtenOut, slotFills },
  );
  return nodes;
}

/** Convert the top-level layers of several canvases as one import. */
export function convertCanvases(
  canvases: readonly (readonly FigmaTreeNode[])[],
  blobs: FigmaBlob[],
  componentLibrary: ReadonlyMap<string, FigmaTreeNode>,
  images: ImageSources,
  push: PushWarning,
): ConvertResult[] {
  const components = new FigmaComponents(componentLibrary, canvases);
  const instances = new KeptInstances(components, canvases);
  const conversion: Conversion = {
    blobs,
    images,
    push,
    components,
    instances,
    nodes: [],
    guidMap: new Map(),
    ncMap: new Map(),
    nodeOf: new Map(),
    copiesIn: new Map(),
    strokeOnly: new Map(),
    kept: [],
    budget: { layersLeft: MAX_LAYERS },
  };
  const { nodes, guidMap, ncMap } = conversion;

  const results = canvases.map((children): ConvertResult => {
    const start = nodes.length;
    const roots = new Set<string>();
    for (const child of children) {
      const root = processNode(conversion, child, CANVAS);
      if (root) roots.add(root.id);
    }
    const own = nodes.slice(start);
    // Slices and sections nested in Figma were promoted to the page.
    for (const { id, parentId } of own) if (parentId === null) roots.add(id);
    return { nodes: own, rootIds: [...roots] };
  });

  resolveInstances(nodes, guidMap, ncMap);
  establishImportedComponentIdentity(nodes);
  // Definitions come after identity, so the sets are complete; assignments
  // resolve swaps against the full guid map.
  applyComponentPropertyRefs(nodes, ncMap, push, instances);
  applyComponentPropertyDefs(nodes, ncMap, guidMap, push, instances);
  applyComponentPropertyAssignments(nodes, ncMap, guidMap, push, instances);
  convertInstanceOverrides(conversion, components, instances, images, push);
  return results;
}

export function convertFigmaTree(
  canvasChildren: FigmaTreeNode[],
  blobs: FigmaBlob[],
  zipImages: FigImages,
  componentLibrary: ReadonlyMap<string, FigmaTreeNode> = buildComponentLibrary([
    { node: {}, type: 'CANVAS', children: canvasChildren },
  ]),
  /** Lossy-import collector. Defaults to a no-op so unit tests that don't care
   *  about warnings can call with the original argument list. */
  push: PushWarning = () => {},
  images: ImageSources = figImageSources(zipImages, blobs, encodeImageDataUrl),
): ConvertResult {
  return convertCanvases(
    [canvasChildren],
    blobs,
    componentLibrary,
    images,
    push,
  )[0]!;
}
