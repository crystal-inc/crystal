import {
  bytesToHex,
  encodeImageDataUrl,
  generateId,
  mapCornerValue,
  mapSideValue,
  perCornerValue,
  uniformValue,
} from '@repo/shared';
import type {
  FigmaBlob,
  FigImages,
  FigmaGUID,
  FigmaNodeChange as NodeChange,
} from './parseFigFile';
import type { FigmaTreeNode } from './buildTree';
import { convertTransform } from './convertTransform';
import {
  convertFills,
  convertStrokes,
  hasImageFill,
  convertImageFit,
  convertImageCropTile,
  resolveFigmaStrokeWeight,
} from './convertPaint';
import { convertEffects } from './convertEffects';
import { convertText } from './convertText';
import { convertBlendMode } from './convertBlendMode';
import { importFigmaAutoLayout } from './normalizeAutoLayout';
import { convertConstraints } from './convertConstraints';
import { convertLayoutGrids } from './convertLayoutGrids';
import { isArc } from './arcSubPaths';
import { FigImportError } from './FigImportError';
import { convertVectorPath } from './convertPath';
import { decodeVectorCommands } from './decodeVectorCommands';
import { convertEndpoints } from './convertEndpoints';
import { convertExportSettings } from './convertExportSettings';
import {
  instanceContent,
  slotAssignments,
  type InstanceContent,
} from './instanceContent';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import {
  resolveInstances,
  guidKey,
  instanceComponent,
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
  isPersistableInnerRatio,
  isValidRadialPointCount,
  parseTransformGeometry,
  type BaseNode,
  type CornerRadius,
  type ImageComponent,
  type NodeType,
  type PathComponent,
  type RadialShapeComponent,
  type SubPath,
} from '@repo/engine/nodes';
import {
  concatAffine,
  nodeLocalAffine,
  RADIAL_MAX_POINT_COUNT,
  RADIAL_MIN_POINT_COUNT,
} from '@repo/engine/geometry';
import {
  combineShapes,
  nodeToSubPaths,
  transformSubPath,
} from '@repo/engine/paths';

// figma variables not yet imported

export interface ConvertResult {
  nodes: BaseNode[];
  rootIds: string[];
}

/**
 * Map every COMPONENT/SYMBOL guid in the document to its Figma tree node,
 * across ALL canvases. Lets a childless INSTANCE on one page resolve a
 * component defined on another (e.g. Figma's hidden components page) so its
 * content can be inlined: the renderer can't texture-snapshot a variant that
 * lives on a different page. The frames that hold an instance's slot content
 * are listed too, for the same reason.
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

  const scaleVec = (
    v: { x: number; y: number } | null,
  ): { x: number; y: number } | null =>
    v ? { x: v.x * sx, y: v.y * sy } : null;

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
    if (p) {
      node.components.path = {
        ...p,
        subPaths: p.subPaths.map((sp) => ({
          ...sp,
          vertices: sp.vertices.map((v) => ({
            ...v,
            x: v.x * sx,
            y: v.y * sy,
            handleIn: scaleVec(v.handleIn),
            handleOut: scaleVec(v.handleOut),
          })),
        })),
      };
    }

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

/** Deepest guid of an override / derived entry path (the targeted node). */
function deepGuidKey(guids: readonly FigmaGUID[] | undefined): string {
  const g = guids?.[guids.length - 1];
  return g ? `${g.sessionID}:${g.localID}` : '';
}

/**
 * Shape signature for matching the SAME geometry across two representations:
 * a derived entry's decoded commandsBlob and a flattened engine node's
 * `path.subPaths`.
 *
 * SCALE-INVARIANT by design: a derived entry is resolved at the INSTANCE's
 * scale (e.g. a 14×14 clock instance of a 24×24 component decodes its ring at
 * ~0.58×), while the flattened node uses the COMPONENT's own (unscaled)
 * geometry. Absolute bbox therefore differs; the vertex count, subpath count,
 * and bbox aspect ratio do not (uniform scaling preserves all three). Also
 * position-independent: nested instances' derived entries carry geometry but
 * no transform/size.
 */
function geomSignature(subPaths: readonly SubPath[]): string {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    n = 0;
  for (const sp of subPaths) {
    for (const v of sp.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
      n++;
    }
  }
  if (n === 0) return '';
  const w = maxX - minX;
  const h = maxY - minY;
  const aspect = h > 1e-3 ? Math.round((w / h) * 100) / 100 : 0;
  return `${n}:${subPaths.length}:${aspect}`;
}

/**
 * Apply the overrides `instanceContent` found no layer for: a source whose
 * components do not carry the ids their instances know the layers by
 * (`overrideKey`). Fill and visibility are matched by shape; the rest is lost.
 *
 * The bridge is `derivedSymbolData`: each derived entry shares the override guid
 * space AND carries the matching node's resolved GEOMETRY (a `commandsBlob`). We
 * decode that geometry to a position-independent shape signature and match it
 * against the flattened path node with the same signature.
 *
 * Why geometry, not transform: nested-instance derived entries carry the
 * geometry blob but NO transform/size, so a transform key can't be built for
 * them. The decoded shape is the one field present in every case.
 *
 * Operand overrides (a boolean op's input vectors) resolve to a signature no
 * flattened node has (the boolean renders as its result only) → no target,
 * correct: the operands aren't drawn. Text (`characters`) and component-swap
 * overrides target nodes without a shape, so, never-silent, they warn.
 */
function applyUnplacedOverrides(
  instanceNc: NodeChange,
  overrides: InstanceContent['unplaced'],
  flattenedDescendants: BaseNode[],
  blobs: FigmaBlob[],
  push: PushWarning,
  instanceId: string,
): void {
  if (overrides.length === 0) return;

  // Attach the instance id to any loss recorded while recoloring its overrides.
  const pushForInstance: PushWarning = (feature, reason) =>
    push(feature, reason, instanceId);

  // override guid → shape signature (via the derived entry that shares the guid space)
  const sigByGuid = new Map<string, string>();
  for (const e of instanceNc.derivedSymbolData ?? []) {
    const guid = deepGuidKey(e.guidPath?.guids);
    const geom = e.fillGeometry?.[0] ?? e.strokeGeometry?.[0];
    if (!guid || geom?.commandsBlob == null) continue;
    const bytes = blobs[geom.commandsBlob]?.bytes;
    if (!bytes) continue;
    const sig = geomSignature(decodeVectorCommands(bytes));
    if (sig) sigByGuid.set(guid, sig);
  }

  // flattened path node → shape signature
  const nodeBySig = new Map<string, BaseNode>();
  for (const node of flattenedDescendants) {
    const subPaths = node.components.path?.subPaths;
    if (!subPaths?.length) continue;
    const sig = geomSignature(subPaths);
    if (sig) nodeBySig.set(sig, node);
  }

  for (const ov of overrides) {
    const sig = sigByGuid.get(deepGuidKey(ov.guidPath?.guids));
    const target = sig ? nodeBySig.get(sig) : undefined;

    // Fill recolor: apply when the bridge matched a target. An unmatched fill
    // override is legitimately common (a boolean-op operand isn't drawn), so it
    // stays silent, matching the pre-existing behavior.
    if (ov.fillPaints && target?.components.fills) {
      target.components.fills = {
        fills: convertFills(ov.fillPaints, pushForInstance),
      };
    }

    // Visibility: hide the matched node.
    if (ov.visible === false && target) {
      target.components.appearance = {
        ...target.components.appearance,
        visible: false,
      };
    }

    // Text / swap overrides can't be matched to flattened content: never-silent.
    if (ov.textData?.characters != null) {
      push(
        'Component property',
        'a per-instance text override was dropped (per-instance text needs the instance renderer)',
        instanceId,
      );
    }
    if (ov.symbolData?.symbolID) {
      push(
        'Component property',
        'a per-instance component-swap override was dropped (per-instance swap needs the instance renderer)',
        instanceId,
      );
    }
  }
}

/** Component/symbol guids defined within a single canvas (its own page). */
function collectComponentGuids(
  children: readonly FigmaTreeNode[],
): Set<string> {
  const set = new Set<string>();
  const walk = (t: FigmaTreeNode): void => {
    if (t.type === 'COMPONENT' || t.type === 'SYMBOL') {
      const key = guidKey(t.node.guid);
      if (key) set.add(key);
    }
    for (const c of t.children) walk(c);
  };
  for (const c of children) walk(c);
  return set;
}

const FRAME_TYPES = new Set([
  'FRAME',
  'COMPONENT',
  'INSTANCE',
  'SYMBOL',
  'COMPONENT_SET',
  'SECTION_OVERLAY',
]);

const SKIP_TYPES = new Set(['CONNECTOR', 'NONE']);

/**
 * How a Figma STAR / REGULAR_POLYGON imports. Figma stores BOTH the parametric
 * params (`count`, `starInnerScale`) AND a pre-flattened `fillGeometry` outline.
 * We preserve the PARAMETRIC identity (an editable `radialShape`, whose contour
 * the engine derives via the ONE radial kernel, never a stored path) when the
 * point count is within the engine's editable range; otherwise we fall back to
 * the flattened path: surfacing the loss (never silent) only when the params
 * were actually present but unrepresentable. Returns `null` for non-radial types.
 */
type RadialDecision =
  | {
      kind: 'parametric';
      nodeType: 'polygon' | 'star';
      params: RadialShapeComponent;
    }
  | { kind: 'static-path'; feature: string | null; reason: string | null };

function resolveRadial(
  figmaType: string,
  nc: NodeChange,
): RadialDecision | null {
  if (figmaType !== 'STAR' && figmaType !== 'REGULAR_POLYGON') return null;
  const isStar = figmaType === 'STAR';
  const feature = isStar ? 'Star' : 'Polygon';
  const count = nc.count;

  // No parametric count ⇒ Figma omitted the params for this shape; the flattened
  // fillGeometry path is the faithful representation, so there is no loss to report.
  if (count === undefined)
    return { kind: 'static-path', feature: null, reason: null };

  if (!isValidRadialPointCount(count)) {
    return {
      kind: 'static-path',
      feature,
      reason: `${feature} has ${count} points, outside the editable range ${RADIAL_MIN_POINT_COUNT}–${RADIAL_MAX_POINT_COUNT}; imported as a static path`,
    };
  }

  if (isStar) {
    const innerRatio = nc.starInnerScale;
    if (innerRatio === undefined || !isPersistableInnerRatio(innerRatio)) {
      return {
        kind: 'static-path',
        feature,
        reason:
          'Star inner ratio was missing or out of range; imported as a static path',
      };
    }
    return {
      kind: 'parametric',
      nodeType: 'star',
      params: { pointCount: count, innerRatio },
    };
  }

  return {
    kind: 'parametric',
    nodeType: 'polygon',
    params: { pointCount: count },
  };
}

function mapNodeType(
  figmaType: string,
  nc: NodeChange,
  hasChildren: boolean,
): NodeType | null {
  // CONNECTOR / NONE: engine has no equivalent
  if (SKIP_TYPES.has(figmaType)) return null;

  // INSTANCE: instance metadata filled in by Pass 2 (resolveInstances).
  // COMPONENT / COMPONENT_SET / SYMBOL: flags applied below in processNode.
  if (figmaType === 'SECTION') return 'section';
  // GROUP is a pure grouping container: a transform + children with no box of
  // its own. It maps to the engine's box-less 'group' node (NOT a frame), so
  // it carries neither fill/stroke nor clip/auto-layout (see processNode).
  if (figmaType === 'GROUP') return 'group';
  if (FRAME_TYPES.has(figmaType)) return 'frame';

  // BOOLEAN_OPERATION: Figma pre-flattens the boolean result into the node's
  // own fill/stroke geometry, so it imports as a `path`. This MUST run before
  // the `hasChildren` promotion below: a boolean op carries its operand
  // shapes as children, but rendering those instead of the flattened result
  // would show every operand (wrong for subtract / intersect / exclude).
  if (figmaType === 'BOOLEAN_OPERATION') return 'path';

  // Any non-frame node carrying children is promoted to a frame; otherwise
  // the children would be silently dropped (we have no rect-with-children
  // or image-with-children model). Must run before the image-fill check so
  // an image-filled rectangle with a text child keeps its text.
  if (hasChildren) return 'frame';

  if (figmaType === 'TEXT') return 'text';

  if (hasImageFill(nc.fillPaints) || hasImageFill(nc.backgroundPaints))
    return 'image';

  if (figmaType === 'SLICE') return 'slice';

  if (figmaType === 'RECTANGLE' || figmaType === 'ROUNDED_RECTANGLE')
    return 'rect';
  // A plain ellipse renders via the ellipse primitive; an arc/donut ellipse
  // (progress ring, pie) goes to a path: the primitive can't express the inner
  // radius / partial sweep.
  if (figmaType === 'ELLIPSE')
    return nc.arcData && isArc(nc.arcData) ? 'path' : 'ellipse';
  // Arrowheads render only on `arrow` nodes.
  // convertEndpoints is the single source of truth: non-null = there is
  // something visible to render.
  if (figmaType === 'LINE') return convertEndpoints(nc) ? 'arrow' : 'line';

  if (figmaType === 'VECTOR') return 'path';

  // STAR / REGULAR_POLYGON: parametric radial shapes. Preserve the parametric
  // identity (an editable `polygon` / `star` node) when the point count is
  // editable; else route to `path`: Figma's pre-flattened `fillGeometry`, the
  // same command-blob decode a VECTOR / BOOLEAN_OPERATION / arc-ellipse uses.
  // processNode attaches the `radialShape` params / warns on the static fallback.
  const radial = resolveRadial(figmaType, nc);
  if (radial) return radial.kind === 'parametric' ? radial.nodeType : 'path';

  return null;
}

/**
 * A boolean's shape worked out from the layers it combines, for a source that
 * leaves out the flattened result (Figma's clipboard).
 */
function combined(
  { node, children }: FigmaTreeNode,
  convert: (child: FigmaTreeNode, into: BaseNode[]) => unknown,
): ReturnType<typeof convertVectorPath> {
  const shapes = children
    .filter((child) => child.node.visible !== false)
    .map((child) => {
      const nodes: BaseNode[] = [];
      convert(child, nodes);
      return enclosedBy(nodes);
    });
  const path = combineShapes(
    shapes,
    COMBINE[node.booleanOperation ?? ''] ?? 'union',
  );
  return { path, geometrySource: path.subPaths.length > 0 ? 'fill' : 'none' };
}
const COMBINE: Readonly<
  Record<string, Parameters<typeof combineShapes>[1] | undefined>
> = { SUBTRACT: 'subtract', INTERSECT: 'intersect', XOR: 'exclude' };

/** The one shape a converted subtree encloses, where its root's parent has it. */
function enclosedBy(nodes: readonly BaseNode[]): PathComponent {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const shapes = nodes.flatMap((node): PathComponent[] => {
    if (node.components.children || !node.components.appearance.visible)
      return [];
    let place = nodeLocalAffine(node);
    let parent = byId.get(node.parentId ?? '');
    for (; parent; parent = byId.get(parent.parentId ?? ''))
      place = concatAffine(nodeLocalAffine(parent), place);
    const subPaths = nodeToSubPaths(node)
      .filter(({ closed }) => closed)
      .map((subPath) => transformSubPath(subPath, place));
    const fillRule = node.components.path?.fillRule ?? 'nonzero';
    return subPaths.length > 0 ? [{ subPaths, fillRule }] : [];
  });
  return combineShapes(shapes, 'union');
}

function resolveCornerRadius(nc: NodeChange): CornerRadius {
  if (nc.rectangleCornerRadiiIndependent) {
    return perCornerValue({
      topLeft: nc.rectangleTopLeftCornerRadius ?? 0,
      topRight: nc.rectangleTopRightCornerRadius ?? 0,
      bottomRight: nc.rectangleBottomRightCornerRadius ?? 0,
      bottomLeft: nc.rectangleBottomLeftCornerRadius ?? 0,
    });
  }
  return uniformValue(nc.cornerRadius ?? 0);
}

type ImageSources = (key: string | number) => string | undefined;

/** Resolve each ZIP hash or legacy blob index once across all imported pages.
 * Only the registered keys survive a lookup, never a second set of image bytes. */
export function figImageSources(
  zip: FigImages,
  blobs: FigmaBlob[],
  register: (bytes: Uint8Array) => string,
): ImageSources {
  const sources = new Map<string | number, string>();
  return (key) => {
    const known = sources.get(key);
    if (known !== undefined) return known;
    const bytes = typeof key === 'string' ? zip.get(key) : blobs[key]?.bytes;
    if (!bytes) return undefined;
    const src = register(bytes);
    sources.set(key, src);
    return src;
  };
}

function resolveImageSrc(
  nc: NodeChange,
  images: ImageSources,
  push?: PushWarning,
): ImageComponent | null {
  const imgPaint =
    hasImageFill(nc.fillPaints) ?? hasImageFill(nc.backgroundPaints);
  if (!imgPaint) return null;
  const fit = convertImageFit(imgPaint.imageScaleMode);
  const extras = convertImageCropTile(imgPaint, fit, push);

  // Prefer modern ZIP images, falling back to legacy kiwi blobs.
  const hash = imgPaint.image?.hash;
  const blobIndex = imgPaint.image?.dataBlob;
  const src =
    (hash && images(bytesToHex(hash))) ??
    (blobIndex != null && blobIndex >= 0 ? images(blobIndex) : undefined);
  if (src !== undefined) return { src, fit, ...extras };

  // The paint references an image, but its bytes are absent from the payload
  // (no matching hash in the zip images, no valid blob). The layer still imports
  // as an image node, but with an empty box: surface why instead of leaving a
  // silent blank.
  push?.(
    'Image',
    'The image data was missing from the imported file, so this layer imported empty',
  );
  return null;
}

/**
 * How many more layers a page may still come to. Components showing one another multiply, so a
 * few hundred bytes can ask for billions; the largest page seen in a real file has half a million.
 */
interface PageProgress {
  layersLeft: number;
  /** Layers that fill a slot: no layer of the component whose changes are matched by shape. */
  readonly inSlots: Set<BaseNode>;
}
const MAX_PAGE_LAYERS = 5_000_000;

/** What fills a slot stands outside its component, and may show that component again. */
function chainInSlot(
  chain: ReadonlySet<string>,
  { component, content }: NonNullable<FigmaTreeNode['slot']>,
): Set<string> {
  const inside = new Set(chain).add(content);
  inside.delete(component);
  return inside;
}

function processNode(
  treeNode: FigmaTreeNode,
  parentId: string | null,
  parentWorldOffset: { x: number; y: number },
  parentFigmaType: string | null,
  blobs: FigmaBlob[],
  images: ImageSources,
  allNodes: BaseNode[],
  guidMap: Map<string, string>,
  ncMap: Map<string, NodeChange>,
  componentLibrary: Map<string, FigmaTreeNode>,
  currentCanvasGuids: Set<string>,
  flattenChain: Set<string>,
  page: PageProgress,
  push: PushWarning,
): string | null {
  if (page.layersLeft-- <= 0)
    throw new FigImportError(
      'limit-exceeded',
      'The design has too many layers',
    );
  const nc = treeNode.node;
  const nodeType = mapNodeType(treeNode.type, nc, treeNode.children.length > 0);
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
      x: transform.x + parentWorldOffset.x,
      y: transform.y + parentWorldOffset.y,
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

  ncMap.set(node.id, nc);
  const ownKey = guidKey(nc.guid);
  if (ownKey) guidMap.set(ownKey, node.id);

  // Appearance. Deliberately import every node UNLOCKED: Figma files lock
  // decorative/background layers (e.g. gradient washes), which then can't be
  // selected on canvas or via the layers panel, blocking inspection/debugging.
  // We'd rather surface everything as editable on import than faithfully carry
  // a lock the user can't easily clear. (Figma's `nc.locked` is ignored.)
  node.components.appearance = {
    opacity: nc.opacity ?? 1,
    visible: nc.visible !== false,
    locked: false,
    blendMode: convertBlendMode(nc.blendMode, pushForNode),
  };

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
    const paintSource =
      (nodeType === 'frame' || nodeType === 'section') &&
      nc.backgroundPaints?.length
        ? nc.backgroundPaints
        : nc.fillPaints;
    if (
      (nodeType === 'frame' || nodeType === 'section') &&
      hasImageFill(paintSource)
    ) {
      // Figma frames may use image fills as backgrounds. The engine's frame
      // paint carrier cannot render one without replacing the container (and
      // therefore losing its children), so retain the frame and surface the
      // dropped background through the common warning channel.
      pushForNode(
        'Image background',
        'A frame image background could not be represented and was dropped',
      );
    }
    const fills =
      nodeType === 'text' && paintSource === undefined
        ? (node.components.fills?.fills ?? [])
        : convertFills(
            paintSource,
            pushForNode,
            nodeType === 'text'
              ? (paint) =>
                  resolveImageSrc(
                    { ...nc, fillPaints: [paint] },
                    images,
                    pushForNode,
                  )?.src ?? null
              : undefined,
          );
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
    const strokes = convertStrokes(
      nc.strokePaints,
      resolveFigmaStrokeWeight(nc),
      nc.strokeAlign,
      pushForNode,
      nc.dashPattern,
      nc.strokeCap,
    );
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
        : resolveCornerRadius(nc),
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
    node.components.text = convertText(
      nc,
      pushForNode,
      (paint) =>
        resolveImageSrc({ ...nc, fillPaints: [paint] }, images, pushForNode)
          ?.src ?? null,
    );
  }

  // Image
  if (nodeType === 'image') {
    const resolved = resolveImageSrc(nc, images, pushForNode);
    if (resolved) {
      node.components.image = resolved;
    }
  }

  // Path geometry: decode the flattened command stream from the referenced
  // blob (covers VECTOR icons, stroke-only outline icons, and pre-flattened
  // boolean ops).
  if (nodeType === 'path') {
    const converted = convertVectorPath(nc, blobs);
    const { path, geometrySource } =
      converted.geometrySource === 'none' && treeNode.children.length > 0
        ? combined(treeNode, (child, nodes) =>
            processNode(
              child,
              null,
              { x: 0, y: 0 },
              treeNode.type,
              blobs,
              images,
              nodes,
              new Map(),
              new Map(),
              componentLibrary,
              currentCanvasGuids,
              flattenChain,
              page,
              () => {},
            ),
          )
        : converted;
    node.components.path = path;
    if (geometrySource === 'none' && path.subPaths.length === 0) {
      pushForNode(
        'Vector geometry',
        `The ${treeNode.type.toLowerCase()} shape had no decodable path geometry and imported empty`,
      );
    }
    if (geometrySource === 'stroke') {
      // strokeGeometry is an already-outlined region: paint it with the stroke
      // color as a fill, and drop the stroke so the outline isn't re-stroked.
      node.components.fills = {
        fills: convertFills(nc.strokePaints, pushForNode),
      };
      if (node.components.strokes) node.components.strokes = { strokes: [] };
    }
    // An open line has no inside to fill or to keep a stroke in.
    if (geometrySource === 'lines') node.components.fills = { fills: [] };
    if (geometrySource === 'lines' || geometrySource === 'fill-and-lines')
      node.components.strokes = {
        strokes: (node.components.strokes?.strokes ?? []).map((stroke) => ({
          ...stroke,
          position: 'center',
        })),
      };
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
  // Instance flatten → EDITABLE content. Imported component instances are
  // inlined as their real vector children instead of being kept as instances
  // (which render as a blurry texture-snapshot you can't select/edit: users
  // expect imported icons to behave like any other SVG/vector). A childless
  // instance inlines its component's content (from any canvas); an instance
  // that already carries its resolved children renders them directly. The
  // `instance` marker is kept ONLY as a fallback when a childless instance's
  // component isn't in the file (so a missing icon still shows something).
  // `flattenChain` breaks component-references-itself cycles.
  let childrenTree: readonly FigmaTreeNode[] = treeNode.children;
  let childFlattenChain = flattenChain;
  let flattenedInstance: InstanceContent | undefined;
  let componentSize: { x: number; y: number } | undefined;
  if (figmaType === 'INSTANCE' && treeNode.children.length === 0) {
    const compTree = instanceComponent(nc, componentLibrary);
    const compKey = guidKey(compTree?.node.guid);
    if (compTree && compKey && !flattenChain.has(compKey)) {
      flattenedInstance = instanceContent(
        nc,
        compTree,
        componentLibrary,
        blobs,
        flattenChain,
      );
      childrenTree = flattenedInstance.children;
      childFlattenChain = new Set(flattenChain).add(compKey);
      componentSize = compTree.node.size;
    }
  }

  // Fallback only: a childless instance whose component we couldn't inline.
  if (
    figmaType === 'INSTANCE' &&
    !flattenedInstance &&
    treeNode.children.length === 0
  ) {
    // Pass 2 (resolveInstances) fills these with real ids.
    node.components.instance = { componentSetId: '', variantId: '' };
  }

  // Frame-like: recurse children. Each child's parentId is set inside
  // processNode; the scene graph resolves the child list from parent links,
  // so we only need to record clipContent + layout on the parent.
  if (node.components.children) {
    const childWorldOffset = {
      x: parentWorldOffset.x + transform.x,
      y: parentWorldOffset.y + transform.y,
    };
    const flattenStart = allNodes.length;
    for (const child of childrenTree) {
      const childStart = allNodes.length;
      processNode(
        child,
        node.id,
        childWorldOffset,
        treeNode.type,
        blobs,
        images,
        allNodes,
        guidMap,
        ncMap,
        componentLibrary,
        currentCanvasGuids,
        child.slot
          ? chainInSlot(childFlattenChain, child.slot)
          : childFlattenChain,
        page,
        push,
      );
      if (child.slot)
        for (const layer of allNodes.slice(childStart)) page.inSlots.add(layer);
    }
    if (flattenedInstance) {
      const flattened = allNodes.slice(flattenStart);
      // Content still authored in the component's own size must scale to match
      // this instance's or it overflows (the engine doesn't scale a frame's
      // children). Uniform per-axis ratio applied to every descendant's local
      // transform + path geometry.
      if (flattenedInstance.isStretched)
        scaleFlattenedSubtree(flattened, nc.size, componentSize);
      applyUnplacedOverrides(
        nc,
        flattenedInstance.unplaced,
        flattened.filter((layer) => !page.inSlots.has(layer)),
        blobs,
        push,
        node.id,
      );
    }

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
      const directChildren = allNodes
        .slice(flattenStart)
        .filter((child) => child.parentId === node.id);
      const normalizedLayout = importFigmaAutoLayout(
        {
          kind: 'figma-source',
          nodeChange: nc,
          children: directChildren,
          sourceByNodeId: ncMap,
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

  for (
    let dropped = flattenedInstance?.droppedSlots ?? slotAssignments(nc).length;
    dropped > 0;
    dropped--
  )
    pushForNode(
      'Component property',
      `A slot override in "${node.name}" was dropped`,
    );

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

  if (isStandaloneComponent) {
    const synthetic = wrapVariantInComponentSet(node);
    allNodes.push(node);
    allNodes.push(synthetic);
    return synthetic.id;
  }

  allNodes.push(node);
  return node.id;
}

export function convertFigmaTree(
  canvasChildren: FigmaTreeNode[],
  blobs: FigmaBlob[],
  zipImages: FigImages,
  componentLibrary: Map<string, FigmaTreeNode> = new Map(),
  /** Lossy-import collector. Defaults to a no-op so unit tests that don't care
   *  about warnings can call with the original argument list. */
  push: PushWarning = () => {},
  images: ImageSources = figImageSources(zipImages, blobs, encodeImageDataUrl),
): ConvertResult {
  const nodes: BaseNode[] = [];
  const rootIds: string[] = [];
  const guidMap = new Map<string, string>();
  const ncMap = new Map<string, NodeChange>();
  const currentCanvasGuids = collectComponentGuids(canvasChildren);
  const page: PageProgress = {
    layersLeft: MAX_PAGE_LAYERS,
    inSlots: new Set(),
  };

  // Pass 1: build engine nodes, register Figma guids against engine ids,
  // synthetically wrap standalone COMPONENT/SYMBOL in a ComponentSet.
  for (const child of canvasChildren) {
    const id = processNode(
      child,
      null,
      { x: 0, y: 0 },
      null,
      blobs,
      images,
      nodes,
      guidMap,
      ncMap,
      componentLibrary,
      currentCanvasGuids,
      new Set(),
      page,
      push,
    );
    if (id) {
      rootIds.push(id);
    }
  }

  // Pass 1 cleanup: slices and promoted sections that were nested in Figma
  // got flattened to root inside processNode (parentId = null + absolute
  // transform). Their ids weren't surfaced via processNode's return (the
  // recursive call discards it), so collect them here.
  // importFigFile.ts traverses starting from rootIds.
  for (const node of nodes) {
    if (
      (node.type === 'slice' || node.type === 'section') &&
      node.parentId === null &&
      !rootIds.includes(node.id)
    ) {
      rootIds.push(node.id);
    }
  }

  // Pass 2: resolve INSTANCE.componentSetId/variantId by walking
  // from the variant up to its enclosing ComponentSet.
  resolveInstances(nodes, guidMap, ncMap);

  // Pass 3: fill defaultVariantId on real ComponentSets (synthetic Sets
  // already had it set during Pass 1's wrap step).
  establishImportedComponentIdentity(nodes);

  // Pass 4-6: component properties (CP-F). Refs first (independent); defs after
  // Pass 3 so variant axes see the default variant; assignments resolve swap
  // guids against the completed guid map.
  applyComponentPropertyRefs(nodes, ncMap, push);
  applyComponentPropertyDefs(nodes, ncMap, guidMap, push);
  applyComponentPropertyAssignments(nodes, ncMap, guidMap, push);

  return { nodes, rootIds };
}
