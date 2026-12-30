import {
  computeImageHash,
  decodeDataUrl,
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
import type { ImportWarning, SourceImportFont } from '@repo/engine/import';
import { createNode, type BaseNode, type NodeType } from '@repo/engine/nodes';
import { applyCapturedAutoLayout } from './applyCapturedAutoLayout';
import { coalesceCapturedText } from './coalesceCapturedText';
import { mapKind } from './mapKind';
import { convertTransform } from './convertTransform';
import { convertFills, convertStrokes, hasImageFill } from './convertPaint';
import { convertEffects } from './convertEffects';
import { convertText } from './convertText';
import {
  resolveImageSrc,
  isImportAssetWithinCap,
  MAX_IMPORT_ASSET_BYTES,
  wrapPaintedImage,
} from './convertImage';
import {
  appendSvgVectorNodes,
  isSvgDataUrl,
  decodeSvgDataUrl,
} from './convertSvg';
import type { FontFamilyResolver } from './fontFamily';
import { convertWebFonts } from './convertWebFonts';
import {
  lowerCapturedScrollScenes,
  placeScrollSceneSets,
} from './convertScrollScenes';

export type ConvertWebLayersOptions = Readonly<{
  resolveFontFamily?: FontFamilyResolver;
  /** Keep a measured snapshot without inferred layout semantics when false. */
  inferAutoLayout?: boolean;
}>;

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
  assets: Map<string, Uint8Array>;
  fonts?: readonly SourceImportFont[];
  /** `nodeId → file:offset` for nodes whose element declared where it is written in code. */
  codeRefs: Map<string, string>;
}

/**
 * Decide the engine node type for a captured layer.
 *
 * `frame` (carries children) and `text` (carries editable content) keep their
 * own type even with a CSS background-image: demoting either would drop their
 * payload, and a text→image demotion would produce a malformed image+text node.
 * Ellipses keep their silhouette, frames keep children, and current captures use
 * real image paints. Preserve legacy childless rect-image promotion for older payloads.
 */
function resolveNodeType(layer: WebImportLayerNode): NodeType {
  if (
    layer.kind === 'frame' ||
    layer.kind === 'text' ||
    layer.kind === 'ellipse'
  )
    return mapKind(layer.kind);
  if (
    layer.fills.length === 1 &&
    hasImageFill(layer.fills) &&
    !hasImageFill(layer.fills)?.scaleMode
  )
    return 'image';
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
interface ConversionContext {
  readonly assets: readonly WebImportAsset[];
  readonly nodes: BaseNode[];
  readonly frameIds: Set<string>;
  readonly sourceById: Map<string, WebImportLayerNode>;
  readonly warnings: ImportWarning[];
  readonly options: ConvertWebLayersOptions;
  readonly stagedAssets: Map<string, Uint8Array>;
  readonly fontSubstitutions: Set<string>;
  readonly sourceFontFamilies: ReadonlySet<string>;
  readonly decodedFills: Map<
    string,
    { hash: string; bytes: Uint8Array } | null
  >;
}

function applyCapturedStyle(
  node: BaseNode,
  layer: WebImportLayerNode,
  context: ConversionContext,
  skipSourceFill = false,
): void {
  const { assets, warnings, stagedAssets } = context;
  node.components.transform = {
    ...node.components.transform,
    ...convertTransform(layer.rect),
    rotation: layer.rotation ?? node.components.transform.rotation,
  };
  node.components.appearance = {
    opacity: layer.opacity,
    visible: true,
    locked: false,
    blendMode: layer.blendMode ?? 'normal',
  };

  // Paints retain source ordering; image fills stage bytes content-addressed.
  if (node.components.fills && node.type !== 'image') {
    node.components.fills = {
      fills: convertFills(skipSourceFill ? [] : layer.fills, (assetId) => {
        const src = resolveImageSrc(assetId, assets);
        if (!src || !isImportAssetWithinCap(src)) {
          warnings.push({
            nodeId: node.id,
            feature: 'asset',
            reason: `Background image ${src ? 'too large to import' : 'asset missing'} for "${layer.name}"`,
          });
          return null;
        }
        const prepared = context.decodedFills.get(assetId);
        if (prepared) return prepared.hash;
        const decoded = decodeDataUrl(src);
        if (!decoded.ok) {
          warnings.push({
            nodeId: node.id,
            feature: 'asset',
            reason: `Background image could not be decoded for "${layer.name}": ${decoded.reason}`,
          });
          return null;
        }
        const hash = computeImageHash(decoded.bytes);
        stagedAssets.set(hash, decoded.bytes);
        context.decodedFills.set(assetId, { hash, bytes: decoded.bytes });
        return hash;
      }),
    };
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
      cornerRadius:
        typeof layer.cornerRadius === 'number'
          ? uniformValue(layer.cornerRadius)
          : perCornerValue(cornersFromTuple(layer.cornerRadius)),
    };
  }

  // Keep captured clipping and preserve SVG defaults for older payloads.
  if (node.components.children) {
    node.components.children = {
      ...node.components.children,
      clipContent:
        layer.clipsContent ??
        (layer.kind === 'image'
          ? true
          : skipSourceFill || layer.kind === 'svg'
            ? node.components.children.clipContent
            : false),
    };
  }
}

async function processNode(
  layer: WebImportLayerNode,
  parentId: string | null,
  context: ConversionContext,
): Promise<string> {
  const { assets, nodes, warnings, options } = context;
  if (layer.kind === 'image' && layer.fills.length) {
    const start = nodes.length;
    const ownerId = await processNode(
      wrapPaintedImage(layer),
      parentId,
      context,
    );
    for (const pixels of nodes.slice(start + 1)) {
      // SVG groups are boxless; a frame retains their visual ownership while
      // allowing each nested viewport to resize its editable descendants.
      if (pixels.type === 'group') {
        pixels.type = 'frame';
        pixels.components = createNode('frame', {
          ...pixels.components,
          fills: { fills: [] },
        }).components;
      }
      // The image viewport follows its painted owner; decoded SVG geometry
      // scales proportionally inside that viewport when the owner resizes.
      const constraint = pixels.parentId === ownerId ? 'stretch' : 'scale';
      pixels.components.constraints = {
        horizontal: constraint,
        vertical: constraint,
      };
    }
    const src = resolveImageSrc(layer.assetId, assets);
    if (
      nodes.length > start + 1 &&
      src &&
      isSvgDataUrl(src) &&
      (layer.flow?.sizing.horizontal === 'fill' ||
        layer.flow?.sizing.vertical === 'fill')
    )
      warnings.push({
        nodeId: ownerId,
        feature: 'Web import',
        reason: `SVG image aspect-fit when resized is limited by native constraints; preserved the captured editable view for "${layer.name}"`,
      });
    return ownerId;
  }
  // Inline `<svg>` element → editable vectors via the engine's SVG importer (the
  // same decoder behind drag-drop + clipboard). Replaces the whole node with the
  // parsed vector subtree placed at the captured rect.
  if (layer.kind === 'svg') {
    const markup = layer.svg.trim();
    if (markup) {
      try {
        return await appendSvgVectorNodes(
          markup,
          layer,
          parentId,
          nodes,
          warnings,
          (root) => {
            applyCapturedStyle(root, layer, context);
            context.sourceById.set(root.id, layer);
          },
        );
      } catch (err) {
        // A truncated / malformed `<svg>` (the capture-truncation case) makes the
        // engine's parseSvg reject cleanly. Report it as a typed asset diagnostic,
        // NOT an unhandled throw, and fall through to an (empty) placeholder so
        // the layer isn't dropped entirely.
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push({
          feature: 'asset',
          reason: `SVG could not be decoded for "${layer.name}" (truncated or malformed): ${reason}`,
        });
      }
    } else {
      // SVG node with empty markup. Nothing to decode; fall through to a default
      // (empty) path placeholder and surface the loss.
      warnings.push({
        feature: 'Web import',
        reason: `SVG content empty for "${layer.name}"`,
      });
    }
  }

  const nodeType = resolveNodeType(layer);

  // Resolve an image src once: shared by the SVG-as-image interception (next)
  // and the image-node build (below).
  let imageSrc: string | null = null;
  // True when the asset resolved but exceeded the import size cap and was
  // dropped: suppresses the later "asset missing" warning (we already reported
  // the more specific "too large" loss).
  let assetOversized = false;
  if (nodeType === 'image') {
    const assetId =
      layer.kind === 'image'
        ? layer.assetId
        : hasImageFill(layer.fills)?.assetId;
    const resolved = assetId ? resolveImageSrc(assetId, assets) : null;

    // Oversized-asset guard: a data URL far beyond a sane cap is DROPPED (never
    // staged into the node) and reported; a giant asset is never persisted into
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
        return appendSvgVectorNodes(
          markup,
          layer,
          parentId,
          nodes,
          warnings,
          (root) => {
            applyCapturedStyle(
              root,
              layer,
              context,
              layer.kind !== 'svg' && layer.kind !== 'image',
            );
            context.sourceById.set(root.id, layer);
          },
        );
      }
    }
  }

  const transform = {
    ...convertTransform(layer.rect),
    rotation: layer.rotation ?? 0,
  };
  const node = createNode(nodeType, { transform });

  node.id = generateId();
  // Keep the engine's friendly default name (`createNode` set it) for unnamed elements;
  // only override when the capture carried a real authored name.
  if (layer.name) node.name = layer.name;
  node.parentId = parentId;

  applyCapturedStyle(node, layer, context);

  if (layer.kind === 'text') {
    // A measured run begins at the browser's font-cell top, which already includes
    // CSS half-leading. The renderer expects the line-box top; undo that offset
    // while preserving the captured line-height as an editable typography value.
    if (layer.text.measured && layer.text.lineHeight) {
      const lineHeight =
        layer.text.lineHeight.unit === 'px'
          ? layer.text.lineHeight.value
          : (layer.text.fontSize * layer.text.lineHeight.value) / 100;
      node.components.transform.y += (layer.rect.height - lineHeight) / 2;
      // Inference must reserve the same line box that intrinsic layout will
      // measure, otherwise glyph-cell height becomes false parent padding.
      if (layer.rect.width > 0 && layer.rect.height > 0)
        node.components.transform.height = lineHeight;
    }
    node.components.text = convertText(layer, options.resolveFontFamily);
    // A paragraph's own column decides its text mode: one it fills wraps at
    // that width, one sized by its line never wraps.
    if (layer.flow?.sizing.horizontal === 'fill')
      node.components.text.autoResize = 'auto-height';
    else if (layer.flow?.sizing.horizontal === 'hug')
      node.components.text.autoResize = 'auto-width';
    const sourceFamily = layer.text.fontFamily;
    if (options.resolveFontFamily && sourceFamily) {
      const resolved = options.resolveFontFamily(sourceFamily);
      const stack = sourceFamily.split(',').map((name) =>
        name
          .trim()
          .replace(/^["']|["']$/g, '')
          .toLowerCase(),
      );
      if (
        !stack.includes(resolved.toLowerCase()) &&
        !context.sourceFontFamilies.has(resolved) &&
        !context.fontSubstitutions.has(sourceFamily)
      ) {
        context.fontSubstitutions.add(sourceFamily);
        warnings.push({
          nodeId: node.id,
          feature: 'Font',
          reason: `Font "${sourceFamily}" replaced with "${resolved}"; text metrics may differ`,
        });
      }
    }
  }

  // Image src resolution, for both an image ELEMENT (`kind: 'image'`) and a
  // node PROMOTED from an image FILL (a CSS background-image on a rect/ellipse).
  // An `<img>` element keeps `fit: 'fill'`; a CSS background-image reads as
  // `fit: 'cover'` (the common `background-size: cover` default).
  if (nodeType === 'image') {
    const isImageElement = layer.kind === 'image';
    if (layer.kind === 'ellipse') {
      // An ellipse with a background image flattens to a rectangular image node:
      // the elliptical clip is lost. Surface it rather than dropping silently.
      warnings.push({
        nodeId: node.id,
        feature: 'Web import',
        reason: `Ellipse background image imported as a rectangle for "${layer.name}"`,
      });
    }
    if (imageSrc) {
      node.components.image = {
        src: imageSrc,
        fit: isImageElement ? (layer.imageFit ?? 'fill') : 'cover',
      };
    } else if (!assetOversized) {
      // Asset missing from the payload: skip the src (the node renders as an
      // empty box) and surface the loss rather than dropping it silently. An
      // asset dropped for being OVERSIZED already reported its own loss above.
      warnings.push({
        nodeId: node.id,
        feature: 'asset',
        reason: `Image asset missing for "${layer.name}"`,
      });
    }
  }

  nodes.push(node);
  context.sourceById.set(node.id, layer);

  if (layer.kind === 'frame') {
    for (const child of options.inferAutoLayout === false
      ? layer.children
      : coalesceCapturedText(layer)) {
      // Per-node resilience: a single child that fails to convert (malformed SVG,
      // an unexpected shape, a bad text doc, …) is SKIPPED with a warning instead
      // of aborting the WHOLE import; the same "surface the loss, never fail
      // silently" contract the rest of this file follows. The catch sits at the
      // nearest parent, so only the failing child's subtree is dropped; siblings
      // and already-pushed ancestors survive.
      const checkpoint = nodes.length;
      try {
        await processNode(child, node.id, context);
      } catch (err) {
        nodes.length = checkpoint;
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push({
          feature: 'Web import',
          reason: `Skipped "${child.name || child.kind}" (conversion failed: ${reason})`,
        });
      }
    }
  }

  if (layer.kind === 'frame' && layer.children.length > 0)
    context.frameIds.add(node.id);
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
export async function convertWebLayers(
  tree: WebImportLayerTree,
  options: ConvertWebLayersOptions = {},
): Promise<ConvertResult> {
  const sourceFonts = convertWebFonts(
    tree.fonts ?? [],
    options.resolveFontFamily,
  );
  const resolvedOptions = {
    ...options,
    resolveFontFamily: sourceFonts.resolveFontFamily,
  };
  const nodes: BaseNode[] = [];
  const warnings: ImportWarning[] = [];
  const stagedAssets = new Map<string, Uint8Array>();
  // Root-level never-crash net: per-child failures are already contained in
  // `processNode`, but the ROOT node has no parent loop to catch it. Any root
  // conversion failure (a truncated SVG-as-image root, a malformed root, …) is
  // reported as a typed diagnostic and yields an empty forest rather than
  // aborting the whole import with an unhandled throw.
  const rootIds: string[] = [];
  const frameIds = new Set<string>();
  const sourceById = new Map<string, WebImportLayerNode>();
  try {
    rootIds.push(
      await processNode(tree.root, null, {
        assets: tree.assets,
        nodes,
        frameIds,
        sourceById,
        warnings,
        options: resolvedOptions,
        sourceFontFamilies: new Set(
          sourceFonts.fonts.map((font) => font.family),
        ),
        stagedAssets,
        fontSubstitutions: new Set(),
        decodedFills: new Map(),
      }),
    );
  } catch (err) {
    nodes.length = 0;
    const reason = err instanceof Error ? err.message : String(err);
    warnings.push({
      feature: 'asset',
      reason: `Skipped "${tree.root.name || tree.root.kind}" (conversion failed: ${reason})`,
    });
  }
  const scrollScenes = lowerCapturedScrollScenes(
    nodes,
    sourceById,
    rootIds,
    frameIds,
    warnings,
  );
  if (options.inferAutoLayout !== false)
    applyCapturedAutoLayout(nodes, frameIds, warnings, sourceById);
  placeScrollSceneSets(nodes, scrollScenes);
  const live = new Set(nodes.map((node) => node.id));
  const codeRefs = new Map<string, string>();
  for (const [id, layer] of sourceById) {
    const ref = layer.interaction?.codeRef;
    if (ref && live.has(id)) codeRefs.set(id, ref);
  }
  return {
    nodes,
    rootIds,
    warnings,
    assets: stagedAssets,
    codeRefs,
    ...(sourceFonts.fonts.length ? { fonts: sourceFonts.fonts } : {}),
  };
}
