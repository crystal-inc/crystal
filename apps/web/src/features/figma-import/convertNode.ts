import { generateId } from '@repo/shared';
import type { FigmaBlob, FigmaNodeChange as NodeChange } from './parseFigFile';
import type { FigmaTreeNode } from './buildTree';
import { convertTransform } from './convertTransform';
import { convertFills, convertStrokes, hasImageFill } from './convertPaint';
import { convertEffects } from './convertEffects';
import { convertText } from './convertText';
import { convertBlendMode } from './convertBlendMode';
import { convertLayout, convertLayoutChild } from './convertLayout';
import { convertPath } from './convertPath';
import { convertArrowheads } from './convertArrowheads';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { resolveInstances, guidKey } from './resolveInstances';
import { resolveDefaultVariants } from './resolveDefaultVariants';
import { createNode, type BaseNode, type NodeType } from '@repo/engine/nodes';

// figma variables not yet imported

export interface ConvertResult {
  nodes: BaseNode[];
  rootIds: string[];
}

const FRAME_TYPES = new Set([
  'FRAME',
  'GROUP',
  'COMPONENT',
  'INSTANCE',
  'SYMBOL',
  'COMPONENT_SET',
  'SECTION_OVERLAY',
]);

const SKIP_TYPES = new Set(['CONNECTOR', 'NONE']);

function mapNodeType(figmaType: string, nc: NodeChange, hasChildren: boolean): NodeType | null {
  // CONNECTOR / NONE: engine has no equivalent
  if (SKIP_TYPES.has(figmaType)) return null;

  // INSTANCE: instance metadata filled in by Pass 2 (resolveInstances).
  // COMPONENT / COMPONENT_SET / SYMBOL: flags applied below in processNode.
  if (figmaType === 'SECTION') return 'section';
  if (FRAME_TYPES.has(figmaType)) return 'frame';

  // Any non-frame node carrying children is promoted to a frame — otherwise
  // the children would be silently dropped (we have no rect-with-children
  // or image-with-children model). Must run before the image-fill check so
  // an image-filled rectangle with a text child keeps its text.
  if (hasChildren) return 'frame';

  if (hasImageFill(nc.fillPaints) || hasImageFill(nc.backgroundPaints)) return 'image';

  if (figmaType === 'SLICE') return 'slice';

  if (figmaType === 'RECTANGLE' || figmaType === 'ROUNDED_RECTANGLE') return 'rect';
  if (figmaType === 'ELLIPSE') return 'ellipse';
  if (figmaType === 'TEXT') return 'text';
  // Engine renders arrowheads only on 'arrow' nodes (LineShape ignores them).
  // convertArrowheads is the single source of truth: non-null = there is
  // something visible to render.
  if (figmaType === 'LINE') return convertArrowheads(nc) ? 'arrow' : 'line';

  if (figmaType === 'VECTOR') return 'path';

  // STAR / REGULAR_POLYGON: parametric shape, not decoded by parseFigFile
  // BOOLEAN_OPERATION: boolean ops not stored in engine; flattening would require polyclip evaluation
  if (
    figmaType === 'STAR' ||
    figmaType === 'REGULAR_POLYGON' ||
    figmaType === 'BOOLEAN_OPERATION'
  ) {
    return 'rect';
  }

  return null;
}


function resolveCornerRadius(
  nc: NodeChange,
): number | [number, number, number, number] {
  if (nc.rectangleCornerRadiiIndependent) {
    return [
      nc.rectangleTopLeftCornerRadius ?? 0,
      nc.rectangleTopRightCornerRadius ?? 0,
      nc.rectangleBottomRightCornerRadius ?? 0,
      nc.rectangleBottomLeftCornerRadius ?? 0,
    ];
  }
  return nc.cornerRadius ?? 0;
}

function resolveImageSrc(nc: NodeChange, blobs: FigmaBlob[], zipImages: Map<string, Uint8Array>): string | null {
  const imgPaint = hasImageFill(nc.fillPaints) ?? hasImageFill(nc.backgroundPaints);
  if (!imgPaint) return null;

  // Detect MIME type from image bytes
  function detectMime(bytes: Uint8Array): string {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes.length > 9 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
    if (bytes[0] === 0x3c) return 'image/svg+xml';
    return 'image/png'; // fallback — PixiJS needs a known type
  }

  // Convert bytes to data URL so PixiJS can identify the format
  function toDataUrl(bytes: Uint8Array): string {
    const mime = detectMime(bytes);
    // Encode in 8KB chunks to avoid O(n²) string concatenation
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    return `data:${mime};base64,${btoa(chunks.join(''))}`;
  }

  // Try ZIP images first (modern .fig format) — match by image hash
  if (imgPaint.image?.hash) {
    const hashHex = Array.from(imgPaint.image.hash).map(b => b.toString(16).padStart(2, '0')).join('');
    const imgBytes = zipImages.get(hashHex);
    if (imgBytes) {
      return toDataUrl(imgBytes);
    }
  }

  // Fallback to kiwi blobs (older format)
  const blobIndex = imgPaint.image?.dataBlob;
  if (blobIndex != null && blobIndex >= 0 && blobIndex < blobs.length) {
    const blob = blobs[blobIndex];
    if (blob?.bytes) {
      return toDataUrl(blob.bytes);
    }
  }

  return null;
}

function processNode(
  treeNode: FigmaTreeNode,
  parentId: string | null,
  parentWorldOffset: { x: number; y: number },
  parentFigmaType: string | null,
  blobs: FigmaBlob[],
  zipImages: Map<string, Uint8Array>,
  allNodes: BaseNode[],
  guidMap: Map<string, string>,
  ncMap: Map<string, NodeChange>,
): string | null {
  const nc = treeNode.node;
  const nodeType = mapNodeType(treeNode.type, nc, treeNode.children.length > 0);
  if (!nodeType) return null;

  const transform = convertTransform(nc.transform, nc.size);
  const node = createNode(nodeType, { transform });

  // Override id and set metadata
  node.id = generateId();
  node.name = nc.name ?? nodeType;

  // Promote node to document root with absolute world coords.
  function promoteToRoot(): void {
    node.parentId = null;
    node.components.transform = {
      ...node.components.transform,
      x: transform.x + parentWorldOffset.x,
      y: transform.y + parentWorldOffset.y,
    };
  }

  // Slice must live at the document root — promote out of any Figma parent and
  // convert its local transform to absolute world coords using the accumulated
  // parent offset. Other node types keep their parent-relative position.
  if (nodeType === 'slice') {
    promoteToRoot();
  } else if (nodeType === 'section') {
    if (parentFigmaType === 'SECTION') {
      // Nested section — keep inside its section parent with parent-relative transform.
      node.parentId = parentId;
    } else {
      // Section inside a non-section Figma parent — promote to root with absolute coords.
      promoteToRoot();
    }
  } else {
    node.parentId = parentId;
  }

  ncMap.set(node.id, nc);
  const ownKey = guidKey(nc.guid);
  if (ownKey) guidMap.set(ownKey, node.id);

  // Appearance
  node.components.appearance = {
    opacity: nc.opacity ?? 1,
    visible: nc.visible !== false,
    locked: nc.locked === true,
    blendMode: convertBlendMode(nc.blendMode),
  };

  // Fills: frames use backgroundPaints, other shapes use fillPaints
  if (nodeType !== 'image' && nodeType !== 'line') {
    const paintSource = ((nodeType === 'frame' || nodeType === 'section') && nc.backgroundPaints?.length)
      ? nc.backgroundPaints
      : nc.fillPaints;
    const fills = convertFills(paintSource);
    if (fills.length > 0 || node.components.fills) {
      node.components.fills = { fills };
    }
  }

  // Strokes
  if (node.components.strokes) {
    const strokes = convertStrokes(nc.strokePaints, nc.strokeWeight, nc.strokeAlign);
    node.components.strokes = { strokes };
  }

  // Corner radius (rect and frame)
  if (node.components.cornerRadius) {
    node.components.cornerRadius = { cornerRadius: resolveCornerRadius(nc) };
  }

  // Corner smoothing
  if (node.components.cornerSmoothing) {
    node.components.cornerSmoothing = {
      cornerSmoothing: nc.cornerSmoothing ?? 0,
    };
  }

  // Effects
  if (node.components.effects) {
    const effects = convertEffects(nc.effects);
    node.components.effects = { effects };
  }

  // Text
  if (nodeType === 'text') {
    node.components.text = convertText(nc);
  }

  // Image
  if (nodeType === 'image') {
    const src = resolveImageSrc(nc, blobs, zipImages);
    if (src) {
      node.components.image = { src, fit: 'fill' };
    }
  }

  // Path geometry
  if (nodeType === 'path') {
    node.components.path = convertPath(nc.vectorData);
  }

  // Arrowheads (arrow nodes — mapNodeType promotes LINE to 'arrow' when there
  // is anything to render).
  if (nodeType === 'arrow') {
    const arrowheads = convertArrowheads(nc);
    if (arrowheads) {
      node.components.arrowheads = arrowheads;
    }
  }

  // Component / ComponentSet flags. ComponentSet also gets the component
  // flag (matches the editor's createComponent invariant: an outer Set is
  // itself a component). INSTANCE handled in Pass 2.
  const figmaType = treeNode.type;
  if (figmaType === 'COMPONENT_SET') {
    node.components.componentSet = { defaultVariantId: '' }; // filled by Pass 3
    node.components.component = { isComponent: true };
  }
  if (figmaType === 'COMPONENT' || figmaType === 'SYMBOL') {
    node.components.component = { isComponent: true };
  }
  if (figmaType === 'INSTANCE') {
    // Pass 2 (resolveInstances) fills these with real ids.
    node.components.instance = { mainComponentId: '', activeVariantId: '' };
  }

  // Frame-like: recurse children. Each child's parentId is set inside
  // processNode; the scene graph resolves the child list from parent links,
  // so we only need to record clipContent + layout on the parent.
  if (node.components.children) {
    const childWorldOffset = {
      x: parentWorldOffset.x + transform.x,
      y: parentWorldOffset.y + transform.y,
    };
    for (const child of treeNode.children) {
      processNode(child, node.id, childWorldOffset, treeNode.type, blobs, zipImages, allNodes, guidMap, ncMap);
    }
    const layout = convertLayout(nc);
    node.components.children = {
      clipContent: nc.frameMaskDisabled !== true,
      layout: layout ?? null,
    };
  }

  // Per-child auto-layout properties
  const layoutChild = convertLayoutChild(nc);
  if (layoutChild) {
    node.components.layoutChild = layoutChild;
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
  zipImages: Map<string, Uint8Array>,
): ConvertResult {
  const nodes: BaseNode[] = [];
  const rootIds: string[] = [];
  const guidMap = new Map<string, string>();
  const ncMap = new Map<string, NodeChange>();

  // Pass 1 — build engine nodes, register Figma guids against engine ids,
  // synthetically wrap standalone COMPONENT/SYMBOL in a ComponentSet.
  for (const child of canvasChildren) {
    const id = processNode(child, null, { x: 0, y: 0 }, null, blobs, zipImages, nodes, guidMap, ncMap);
    if (id) {
      rootIds.push(id);
    }
  }

  // Pass 1 cleanup — slices and promoted sections that were nested in Figma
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

  // Pass 2 — resolve INSTANCE.mainComponentId/activeVariantId by walking
  // from the variant up to its enclosing ComponentSet.
  resolveInstances(nodes, guidMap, ncMap);

  // Pass 3 — fill defaultVariantId on real ComponentSets (synthetic Sets
  // already had it set during Pass 1's wrap step).
  resolveDefaultVariants(nodes);

  return { nodes, rootIds };
}
