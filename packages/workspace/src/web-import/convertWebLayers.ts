import {
  cornersFromTuple,
  generateId,
  perCornerValue,
  uniformValue,
} from '@repo/shared';
import type {
  WebImportAsset,
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import { createNode, type BaseNode, type NodeType } from '@repo/engine/nodes';
import { mapKind } from './mapKind';
import { convertTransform } from './convertTransform';
import { convertFills, convertStrokes, hasImageFill } from './convertPaint';
import { convertEffects } from './convertEffects';
import { convertText } from './convertText';
import { resolveImageSrc, isImportAssetWithinCap, MAX_IMPORT_ASSET_BYTES } from './convertImage';
import { appendSvgVectorNodes, isSvgDataUrl, decodeSvgDataUrl } from './convertSvg';
import type { FontFamilyResolver } from './fontFamily';

export type ConvertWebLayersOptions = Readonly<{ resolveFontFamily?: FontFamilyResolver }>;

export interface ConvertResult {
  nodes: BaseNode[];
  rootIds: string[];
  /** Typed, source-located notes about client-side fidelity losses during
   *  conversion (missing/undecodable image assets, truncated SVG, dropped
   *  background images, …). Each carries the offending engine node id when a node
   *  still exists for it, a coarse `feature` bucket (`'asset'` for asset-resolution
   *  failures), and a specific reason. Empty when nothing was lost. A later unit
   *  merges these with the server's capture warnings for the UI. */
  warnings: ImportWarning[];
}

/**
 * Decide the engine node type for a captured layer.
 *
 * `frame` (carries children) and `text` (carries editable content) keep their
 * own type even with a CSS background-image — demoting either would drop their
 * payload, and a text→image demotion would produce a malformed image+text node.
 * Every OTHER childless node with an image fill is promoted to an engine `image`
 * node; the rest map straight through `mapKind`. A background image on a
 * kept-type node is dropped + warned in `processNode`.
 */
function resolveNodeType(layer: WebImportLayerNode): NodeType {
  if (layer.kind === 'frame' || layer.kind === 'text') return mapKind(layer.kind);
  if (hasImageFill(layer.fills)) return 'image';
  return mapKind(layer.kind);
}

/**
 * Build one engine node from a captured layer node, append it (and its
 * descendants) to `nodes`, and return its id. Parents are pushed BEFORE their
 * children so the resulting array is already in insert order for the scene
 * graph (a parent must exist before a child references it via parentId).
 *
 * Async because SVG layers decode through the engine's `parseSvg` importer.
 */
async function processNode(
  layer: WebImportLayerNode,
  parentId: string | null,
  assets: readonly WebImportAsset[],
  nodes: BaseNode[],
  warnings: ImportWarning[],
  options: ConvertWebLayersOptions,
): Promise<string> {
  // Inline `<svg>` element → editable vectors via the engine's SVG importer (the
  // same decoder behind drag-drop + clipboard). Replaces the whole node with the
  // parsed vector subtree placed at the captured rect.
  if (layer.kind === 'svg') {
    const markup = layer.svg.trim();
    if (markup) {
      try {
        return await appendSvgVectorNodes(markup, layer, parentId, nodes, warnings);
      } catch (err) {
        // A truncated / malformed `<svg>` (the capture-truncation case) makes the
        // engine's parseSvg reject cleanly. Report it as a typed asset diagnostic
        // — NOT an unhandled throw — and fall through to an (empty) placeholder so
        // the layer isn't dropped entirely.
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push({
          feature: 'asset',
          reason: `SVG could not be decoded for "${layer.name}" (truncated or malformed): ${reason}`,
        });
      }
    } else {
      // SVG node with empty markup — nothing to decode; fall through to a default
      // (empty) path placeholder and surface the loss.
      warnings.push({ feature: 'Web import', reason: `SVG content empty for "${layer.name}"` });
    }
  }

  const nodeType = resolveNodeType(layer);

  // Resolve an image src once — shared by the SVG-as-image interception (next)
  // and the image-node build (below).
  let imageSrc: string | null = null;
  // True when the asset resolved but exceeded the import size cap and was
  // dropped — suppresses the later "asset missing" warning (we already reported
  // the more specific "too large" loss).
  let assetOversized = false;
  if (nodeType === 'image') {
    const assetId = layer.kind === 'image' ? layer.assetId : hasImageFill(layer.fills)?.assetId;
    const resolved = assetId ? resolveImageSrc(assetId, assets) : null;

    // Oversized-asset guard: a data URL far beyond a sane cap is DROPPED (never
    // staged into the node) and reported — a giant asset is never persisted into
    // the CRDT document / handed to the renderer unbounded, and a giant
    // SVG-as-image is skipped BEFORE `parseSvg` decodes it. The node falls
    // through to an empty box.
    if (resolved && !isImportAssetWithinCap(resolved)) {
      assetOversized = true;
      warnings.push({
        feature: 'asset',
        reason: `Image asset too large to import for "${layer.name}" (exceeds ${MAX_IMPORT_ASSET_BYTES} bytes); dropped`,
      });
    } else {
      imageSrc = resolved;
    }

    // An SVG used AS an image (`<img src="*.svg">` / CSS `background:url(*.svg)`):
    // the resolved asset is itself SVG markup. Decode it to editable vectors so
    // it stays crisp and editable. Reuses the same engine importer as inline
    // `<svg>` above.
    if (imageSrc && isSvgDataUrl(imageSrc)) {
      const markup = decodeSvgDataUrl(imageSrc);
      if (markup) {
        if (layer.kind === 'ellipse') {
          warnings.push({
            feature: 'Web import',
            reason: `Ellipse SVG background imported as a rectangle for "${layer.name}"`,
          });
        }
        return appendSvgVectorNodes(markup, layer, parentId, nodes, warnings);
      }
    }
  }

  const transform = convertTransform(layer.rect);
  const node = createNode(nodeType, { transform });

  node.id = generateId();
  // Keep the engine's friendly default name (`createNode` set it) for unnamed elements;
  // only override when the capture carried a real authored name.
  if (layer.name) node.name = layer.name;
  node.parentId = parentId;

  node.components.appearance = {
    opacity: layer.opacity,
    visible: true,
    locked: false,
    blendMode: 'normal',
  };

  // Fills: solid fills convert; image-type fills are handled via node-type
  // promotion (a node with an image fill becomes an engine `image` node, below).
  if (node.components.fills) {
    node.components.fills = { fills: convertFills(layer.fills) };
  }

  // Borders (CSS border) → engine strokes; box-shadow → engine effects. Both are
  // attached only when present so a borderless/shadowless node stays minimal.
  if (layer.strokes && layer.strokes.length > 0) {
    node.components.strokes = { strokes: convertStrokes(layer.strokes) };
  }
  if (layer.effects && layer.effects.length > 0) {
    node.components.effects = { effects: convertEffects(layer.effects) };
  }

  if (node.components.cornerRadius) {
    // `layer.cornerRadius` is a single value or a per-corner [tl,tr,br,bl] tuple;
    // normalize once at the engine ingress boundary.
    node.components.cornerRadius = {
      cornerRadius: typeof layer.cornerRadius === 'number'
        ? uniformValue(layer.cornerRadius)
        : perCornerValue(cornersFromTuple(layer.cornerRadius)),
    };
  }

  // Clip like the source. The extractor reports `clipsContent` per frame from the
  // element's CSS `overflow` (≠ visible → clips), carried through the contract; the
  // synthetic page root is forced to clip (normalize sets clipsContent: true). So a
  // frame masks its children to its bounds exactly where the page did — and content
  // that escaped its real overflow:hidden container via the containment heuristic is
  // still bounded by the page root (the standard design-tool clip-content behaviour).
  if (node.components.children) {
    node.components.children = { ...node.components.children, clipContent: layer.clipsContent ?? false };
  }

  if (layer.kind === 'text') {
    node.components.text = convertText(layer, options.resolveFontFamily);
  }

  // Image src resolution, for both an image ELEMENT (`kind: 'image'`) and a
  // node PROMOTED from an image FILL (a CSS background-image on a rect/ellipse).
  // An `<img>` element keeps `fit: 'fill'`; a CSS background-image reads as
  // `fit: 'cover'` (the common `background-size: cover` default).
  if (nodeType === 'image') {
    const isImageElement = layer.kind === 'image';
    if (layer.kind === 'ellipse') {
      // An ellipse with a background image flattens to a rectangular image node
      // — the elliptical clip is lost. Surface it rather than dropping silently.
      warnings.push({
        nodeId: node.id,
        feature: 'Web import',
        reason: `Ellipse background image imported as a rectangle for "${layer.name}"`,
      });
    }
    if (imageSrc) {
      node.components.image = { src: imageSrc, fit: isImageElement ? 'fill' : 'cover' };
    } else if (!assetOversized) {
      // Asset missing from the payload — skip the src (the node renders as an
      // empty box) and surface the loss rather than dropping it silently. An
      // asset dropped for being OVERSIZED already reported its own loss above.
      warnings.push({
        nodeId: node.id,
        feature: 'asset',
        reason: `Image asset missing for "${layer.name}"`,
      });
    }
  } else if (hasImageFill(layer.fills)) {
    // A frame with a background image AND children stays a frame so its subtree
    // survives; the engine has no frame-with-image-fill model, so the
    // background image is dropped here — flag it.
    warnings.push({
      nodeId: node.id,
      feature: 'Web import',
      reason: `Background image not imported for "${layer.name}"`,
    });
  }

  nodes.push(node);

  if (layer.kind === 'frame') {
    for (const child of layer.children) {
      // Per-node resilience: a single child that fails to convert (malformed SVG,
      // an unexpected shape, a bad text doc, …) is SKIPPED with a warning instead
      // of aborting the WHOLE import — the same "surface the loss, never fail
      // silently" contract the rest of this file follows. The catch sits at the
      // nearest parent, so only the failing child's subtree is dropped; siblings
      // and already-pushed ancestors survive.
      try {
        await processNode(child, node.id, assets, nodes, warnings, options);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push({
          feature: 'Web import',
          reason: `Skipped "${child.name || child.kind}" — conversion failed: ${reason}`,
        });
      }
    }
  }

  return node.id;
}

/**
 * Convert a captured `WebImportLayerTree` into engine nodes. Builds the full
 * `BaseNode[]` (parents before children), the root id list, and a list of
 * client-side fidelity warnings. The caller (a later insert unit) is responsible
 * for adding the nodes to a SceneGraph and surfacing the warnings.
 *
 * Async because SVG layers are decoded to vector geometry through the engine's
 * `parseSvg` importer.
 */
export async function convertWebLayers(tree: WebImportLayerTree, options: ConvertWebLayersOptions = {}): Promise<ConvertResult> {
  const nodes: BaseNode[] = [];
  const warnings: ImportWarning[] = [];
  // Root-level never-crash net: per-child failures are already contained in
  // `processNode`, but the ROOT node has no parent loop to catch it. Any root
  // conversion failure (a truncated SVG-as-image root, a malformed root, …) is
  // reported as a typed diagnostic and yields an empty forest rather than
  // aborting the whole import with an unhandled throw.
  const rootIds: string[] = [];
  try {
    rootIds.push(await processNode(tree.root, null, tree.assets, nodes, warnings, options));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    warnings.push({
      feature: 'asset',
      reason: `Skipped "${tree.root.name || tree.root.kind}" — conversion failed: ${reason}`,
    });
  }
  return { nodes, rootIds, warnings };
}
