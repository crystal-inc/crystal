import { nanoid } from 'nanoid';
import type { FigmaBlob, FigmaNodeChange as NodeChange } from './parseFigFile';
import type { FigmaTreeNode } from './buildTree';
import { convertTransform } from './convertTransform';
import { convertFills, convertStrokes, hasImageFill } from './convertPaint';
import { convertEffects } from './convertEffects';
import { convertText } from './convertText';
import { convertBlendMode } from './convertBlendMode';
import { convertLayout, convertLayoutChild } from './convertLayout';
import { createNode, type BaseNode, type NodeType } from '@repo/engine/nodes';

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
  'SECTION',
  'COMPONENT_SET',
  'SECTION_OVERLAY',
]);

const SKIP_TYPES = new Set(['SLICE', 'CONNECTOR', 'NONE']);

function mapNodeType(figmaType: string, nc: NodeChange, hasChildren: boolean): NodeType | null {
  if (SKIP_TYPES.has(figmaType)) return null;

  if (FRAME_TYPES.has(figmaType)) return 'frame';

  // Figma lets shapes act as containers (e.g. a RECTANGLE with a TEXT child).
  // Our engine has no `rect-with-children` or `image-with-children` model, so
  // promote ANY non-frame node carrying children to a frame — the children
  // would be silently dropped otherwise. For rects this is visually lossless
  // (fills/strokes/cornerRadius copy across); for other shapes the silhouette
  // is sacrificed but the children survive.
  // This MUST run before the image-fill check below, otherwise an image-filled
  // rectangle with a text child would map to 'image' and lose the text.
  if (hasChildren) return 'frame';

  // Image fill overrides shape type for childless nodes only.
  if (hasImageFill(nc.fillPaints) || hasImageFill(nc.backgroundPaints)) return 'image';

  if (figmaType === 'RECTANGLE' || figmaType === 'ROUNDED_RECTANGLE') return 'rect';
  if (figmaType === 'ELLIPSE') return 'ellipse';
  if (figmaType === 'TEXT') return 'text';
  if (figmaType === 'LINE') return 'line';

  // Vector-like types become rect placeholder
  if (
    figmaType === 'VECTOR' ||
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
  blobs: FigmaBlob[],
  zipImages: Map<string, Uint8Array>,
  allNodes: BaseNode[],
): string | null {
  const nc = treeNode.node;
  const nodeType = mapNodeType(treeNode.type, nc, treeNode.children.length > 0);
  if (!nodeType) return null;

  const transform = convertTransform(nc.transform, nc.size);
  const node = createNode(nodeType, transform);

  // Override id and set metadata
  node.id = nanoid();
  node.name = nc.name ?? nodeType;
  node.parentId = parentId;

  // Appearance
  node.components.appearance = {
    opacity: nc.opacity ?? 1,
    visible: nc.visible !== false,
    locked: nc.locked === true,
    blendMode: convertBlendMode(nc.blendMode),
  };

  // Fills: frames use backgroundPaints, other shapes use fillPaints
  if (nodeType !== 'image' && nodeType !== 'line') {
    const paintSource = (nodeType === 'frame' && nc.backgroundPaints?.length)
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

  // Frame-like: recurse children
  if (node.components.children) {
    const childIds: string[] = [];
    for (const child of treeNode.children) {
      const childId = processNode(child, node.id, blobs, zipImages, allNodes);
      if (childId) {
        childIds.push(childId);
      }
    }
    const layout = convertLayout(nc);
    node.components.children = {
      childrenIds: childIds,
      clipContent: nc.frameMaskDisabled !== true,
      layout: layout ?? null,
    };
  }

  // Per-child auto-layout properties
  const layoutChild = convertLayoutChild(nc);
  if (layoutChild) {
    node.components.layoutChild = layoutChild;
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

  for (const child of canvasChildren) {
    const id = processNode(child, null, blobs, zipImages, nodes);
    if (id) {
      rootIds.push(id);
    }
  }

  return { nodes, rootIds };
}
