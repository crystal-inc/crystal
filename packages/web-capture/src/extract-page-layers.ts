import { coverBackgroundCrop } from './css-background-image';
import {
  WebImportLayerNodeSchema,
  type CaptureWarning,
  type WebImportAsset,
  type WebImportLayerNode,
  type WebImportLayerTree,
} from '@repo/api-contracts';
import { CaptureLimitError, type CaptureHost } from './capture-host';
import { withinMs } from './capture-deadline';
import { captureDomSnapshot, type DomLayer } from './dom-snapshot';
import { fetchAssetInPage } from './in-page/fetch-asset';
import { rasterizeSvgFillInPage } from './in-page/rasterize-svg-fill';
import { releaseCaptureState } from './in-page/release-state';
import {
  parseBackground,
  parseBoxShadows,
  parseColor,
  splitCssList,
} from './css-paints';
import type { CaptureLimits } from './capture-limits';
import { nodeWorld, paintsInViewport } from './pipeline/clip-editable-layers';
import { transformAffine, type Affine2D } from '@repo/engine/geometry';

export interface PageLayerExtractionV1 {
  readonly layerTree: WebImportLayerTree;
  readonly warnings: CaptureWarning[];
  readonly nodeCount: number;
  /** Image layers and image fills left without pixels after every fallback. */
  readonly missingImages: number;
}

export interface ExtractPageLayersDeps {
  readonly limits: CaptureLimits;
  readonly pageHeight?: number;
  /** `globalThis` key holding the element to capture; absent = the whole document body. */
  readonly rootKey?: string;
  readonly log?: (event: string, details: Record<string, unknown>) => void;
  /**
   * The one viewport the caller keeps of this extraction, in the root's own space: a scroll
   * state is pruned to it (`pruneViewport`) and nothing outside survives. A layer that is a
   * leaf — a region captured as pixels, or an image — whose own box paints wholly outside it is
   * then not photographed or read, since its node is about to be dropped. Absent, everything is.
   */
  readonly viewport?: { x: number; y: number; width: number; height: number };
}

export function dataUrlPayloadBytes(url: string): number {
  const comma = url.indexOf(',');
  if (comma < 0) return url.length;
  const payload = url.length - comma - 1;
  return /;base64$/i.test(url.slice(0, comma))
    ? Math.floor((payload * 3) / 4)
    : payload;
}

/** Loaded page -> rendered DOM -> editable source tree. Bounds remain in the browser's CSS pixels. */
export async function extractPageLayers(
  host: CaptureHost,
  deps: ExtractPageLayersDeps,
): Promise<PageLayerExtractionV1> {
  const { limits } = deps;
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, limits.maxEvaluateMs, label);
  const stateKey = host.newStateKey();
  try {
    const snapshot = await step(
      'measure rendered DOM',
      host.evaluate(captureDomSnapshot, {
        maxNodes: Math.max(0, limits.maxLayerNodes - 1),
        maxDepth: limits.maxLayerDepth,
        maxSnapshotBytes: limits.maxSnapshotBytes,
        maxHeight: deps.pageHeight ?? limits.maxPageHeight,
        stateKey,
        ...(deps.rootKey ? { rootKey: deps.rootKey } : {}),
      }),
    ).catch((error: unknown) => {
      if (
        error instanceof Error &&
        error.message.includes('CRYSTAL_CAPTURE_SNAPSHOT_LIMIT')
      )
        throw new CaptureLimitError(
          'capture exceeded the editable snapshot byte budget',
        );
      if (
        error instanceof Error &&
        error.message.includes('CRYSTAL_CAPTURE_NODE_LIMIT')
      )
        throw new CaptureLimitError(
          `capture exceeded ${limits.maxLayerNodes} layer nodes`,
        );
      throw error;
    });
    const warnings: CaptureWarning[] = [];
    const warn = (
      code: CaptureWarning['code'],
      message: string,
      name: string,
    ): void => {
      if (warnings.length < 100)
        warnings.push({ code, severity: 'warning', message, path: [name] });
    };
    const assets: WebImportAsset[] = [];
    const rasterizedSvg = new Map<string, string | null>(); // call-local, one raster per source and output size
    const imageSizes = new Map<string, { width: number; height: number }>();
    const byUrl = new Map<string, string | null>(); // call-local memo; bounded by the captured node list
    let assetBytes = 0;
    const keepAsset = (id: string, src: string): string | null => {
      if (
        dataUrlPayloadBytes(src) > limits.maxSingleResourceBytes ||
        assetBytes + src.length > limits.maxTotalAssetBytes
      ) {
        warn(
          'CAPTURE_LIMIT_EXCEEDED',
          `Image asset exceeded capture resource budget`,
          id.slice(0, 80),
        );
        return null;
      }
      const handle = `asset:${assets.length}`;
      assetBytes += src.length;
      assets.push({ id: handle, dataUrl: src });
      return handle;
    };
    let missingImages = 0;
    const unavailableWarned = new Set<string>(); // call-local; once per source URL
    const warnImageUnavailable = (url: string): void => {
      if (unavailableWarned.has(url)) return;
      unavailableWarned.add(url);
      warn(
        'EXTRACTOR_PARTIAL',
        'Image asset unavailable; its layer is preserved without pixels',
        url.slice(0, 80),
      );
    };
    /** The asset handle for `url`, from the page or a native fetch; no warning. */
    const loadAsset = async (url: string): Promise<string | null> => {
      if (byUrl.has(url)) return byUrl.get(url) ?? null;
      let src: string | null = null;
      if (url.startsWith('data:')) src = url;
      else if (assetBytes < limits.maxTotalAssetBytes)
        src =
          (await withinMs(
            host.readLoadedAsset(url, 'Image'),
            limits.maxEvaluateMs,
            'read loaded image',
          ).catch(() => null)) ??
          (await withinMs(
            host.evaluate(fetchAssetInPage, {
              url,
              cap: limits.maxSingleResourceBytes,
              timeout: limits.maxEvaluateMs,
            }),
            limits.maxEvaluateMs,
            'inline image',
          ).catch(() => null));
      const id = src ? keepAsset(url, src) : null;
      byUrl.set(url, id);
      return id;
    };
    const resolveAsset = async (url: string): Promise<string | null> => {
      const id = await loadAsset(url);
      if (!id) warnImageUnavailable(url);
      return id;
    };
    // A page's root is the page: its background, clipped to the captured height. An element
    // capture's root only holds the element (see `elementRoot`), so it paints and clips
    // nothing of its own.
    const root: Extract<WebImportLayerNode, { kind: 'frame' }> = {
      kind: 'frame',
      name: 'Web page',
      rect: {
        x: 0,
        y: 0,
        width: snapshot.width,
        height: deps.pageHeight ?? snapshot.height,
      },
      opacity: 1,
      fills: deps.rootKey
        ? []
        : [
            {
              type: 'solid',
              color: parseColor(snapshot.background) ?? {
                r: 1,
                g: 1,
                b: 1,
                a: 1,
              },
            },
          ],
      cornerRadius: 0,
      clipsContent: !deps.rootKey,
      children: [],
    };
    const documentRect = ({ rect }: DomLayer) => ({
      x: rect.x + snapshot.origin.x,
      y: rect.y + snapshot.origin.y,
      width: rect.width,
      height: rect.height,
    });
    const converted = new Map<number, WebImportLayerNode>();
    const skipped = new Set<number>();
    // Each converted frame's own space carried into the kept viewport's: what `pruneViewport`
    // composes, so a leaf it would drop is known before its pixels are fetched.
    const { viewport } = deps;
    const worlds = new Map<WebImportLayerNode, Affine2D>();
    if (viewport)
      worlds.set(
        root,
        transformAffine({
          ...root.rect,
          x: root.rect.x - viewport.x,
          y: root.rect.y - viewport.y,
          rotation: 0,
        }),
      );
    /** Whether a leaf at `rect` under `parent` survives the caller's viewport. */
    const kept = (
      parent: WebImportLayerNode,
      leaf: Pick<WebImportLayerNode, 'rect' | 'rotation' | 'effects'>,
    ): boolean => {
      const world = viewport && worlds.get(parent);
      return (
        !viewport ||
        !world ||
        paintsInViewport(leaf, world, viewport.width, viewport.height)
      );
    };
    let outputNodes = 1;
    const ranks = new Map<
      WebImportLayerNode,
      { z: number; positioned: boolean; index: number }
    >();
    for (let index = 0; index < snapshot.layers.length; index++) {
      const layer = snapshot.layers[index]!;
      if (skipped.has(layer.parent)) {
        skipped.add(index);
        continue;
      }
      const parent = converted.get(layer.parent) ?? root;
      if (parent.kind !== 'frame') {
        skipped.add(index);
        continue;
      }
      const parentRect = snapshot.layers[layer.parent]?.rect ?? root.rect;
      const rect = layer.transform ?? {
        ...layer.rect,
        x: layer.rect.x - parentRect.x,
        y: layer.rect.y - parentRect.y,
      };
      const paints = parseBackground(
        layer.background,
        layer.backgroundSize,
        rect.width,
        rect.height,
      );
      const color = parseColor(layer.backgroundColor);
      const fills: WebImportLayerNode['fills'] = [
        ...(color && color.a > 0 ? [{ type: 'solid' as const, color }] : []),
        ...paints.fills,
      ];
      const effects = parseBoxShadows(layer.boxShadow);
      for (const effect of effects) {
        const scale = layer.paintScale ?? 1;
        effect.blur *= scale;
        if ('offset' in effect) {
          effect.offset.x *= scale;
          effect.offset.y *= scale;
          effect.spread *= scale;
        }
      }
      for (const [type, value] of [
        ['layer-blur', layer.filter],
        ['background-blur', layer.backdropFilter],
      ] as const) {
        const blur = value.match(/^blur\(([\d.]+)px\)$/);
        if (blur)
          effects.push({
            type,
            blur: Number(blur[1]) * (layer.paintScale ?? 1),
          });
      }
      const base = {
        name: layer.name,
        ...(layer.layout ? { layout: layer.layout } : {}),
        ...(layer.flow ? { flow: layer.flow } : {}),
        ...(layer.textFlow && !layer.rasterReason
          ? { textFlow: layer.textFlow }
          : {}),
        rect,
        ...(layer.transform ? { rotation: layer.transform.rotation } : {}),
        opacity: layer.opacity,
        cornerRadius: layer.radius,
        clipsContent: layer.clipsContent,
        fills,
        effects,
      };
      let node: WebImportLayerNode;
      const rasterReason = layer.rasterReason;
      if (rasterReason) {
        let assetId = `missing:${index}`;
        if (
          assetBytes < limits.maxTotalAssetBytes &&
          kept(parent, { rect, rotation: base.rotation, effects: [] })
        ) {
          try {
            const src = await host.captureVisualRegion({
              stateKey,
              index,
              layer,
              documentRect: documentRect(layer),
              backgroundOnly: false,
              extent: root.rect,
              timeoutMs: limits.maxEvaluateMs,
            });
            if (src) assetId = keepAsset(layer.name, src) ?? assetId;
          } catch (error) {
            deps.log?.('capture: visual fallback failed', { err: error });
          }
        }
        node = {
          ...base,
          kind: 'image',
          assetId,
          imageFit: 'fill',
          fills: [],
          effects: [],
          cornerRadius: 0,
        };
        skipped.add(index);
        warn(
          rasterReason.startsWith('DOM nesting')
            ? 'EXTRACTOR_PARTIAL'
            : 'STYLE_UNSUPPORTED',
          `${rasterReason}; this region remains a separate image layer`,
          layer.name,
        );
      } else if (layer.kind === 'text' && layer.text) {
        const text = layer.text;
        node = {
          ...base,
          kind: 'text',
          text: {
            measured: true,
            sourceId: text.sourceId,
            characters: text.characters,
            fontSize: text.fontSize,
            fontFamily: text.fontFamily,
            color: parseColor(text.color) ?? { r: 0, g: 0, b: 0, a: 1 },
            fontWeight: text.fontWeight,
            fontStyle: text.fontStyle,
            fontOpticalSizing: text.fontOpticalSizing,
            fontOpticalSize: text.fontOpticalSize,
            fontVariations: text.fontVariations,
            ...(text.fontSynthesisWeight ? {} : { fontSynthesisWeight: false }),
            lineHeight: { unit: 'px', value: text.lineHeight },
            letterSpacing: { unit: 'px', value: text.letterSpacing },
            textDecoration: text.textDecoration.includes('underline')
              ? 'underline'
              : text.textDecoration.includes('line-through')
                ? 'strike'
                : 'none',
            textCase:
              text.textCase === 'uppercase'
                ? 'upper'
                : text.textCase === 'lowercase'
                  ? 'lower'
                  : text.textCase === 'capitalize'
                    ? 'title'
                    : 'none',
          },
        };
      } else if (layer.kind === 'svg')
        node = { ...base, kind: 'svg', svg: layer.svg ?? '' };
      else if (layer.kind === 'image') {
        // An image the caller's viewport drops is never read; nothing of it reaches the tree.
        const read = kept(parent, base);
        const asset = layer.src && read ? await loadAsset(layer.src) : null;
        if (!asset && read) {
          missingImages += 1;
          if (layer.src) warnImageUnavailable(layer.src);
        }
        const assetId = asset ?? `missing:${index}`;
        node = {
          ...base,
          kind: 'image',
          assetId,
          imageFit: layer.imageFit ?? 'fill',
        };
      } else node = { ...base, kind: 'frame', children: [] };
      if (layer.blendMode !== 'normal' && !rasterReason) {
        const parsed = WebImportLayerNodeSchema.safeParse({
          ...node,
          blendMode: layer.blendMode,
        });
        if (parsed.success) node = parsed.data;
        else
          warn(
            'STYLE_UNSUPPORTED',
            `Unsupported blend mode: ${layer.blendMode}`,
            layer.name,
          );
      }
      if (paints.unsupported.length && !rasterReason) {
        let assetId: string | null = null;
        if (
          assetBytes < limits.maxTotalAssetBytes &&
          // A frame can outlive the viewport through its children, its paint with it.
          (node.kind === 'frame' || kept(parent, node))
        ) {
          try {
            const src = await host.captureVisualRegion({
              stateKey,
              index,
              layer,
              documentRect: documentRect(layer),
              backgroundOnly: true,
              extent: root.rect,
              timeoutMs: limits.maxEvaluateMs,
            });
            if (src) assetId = keepAsset(layer.name, src);
          } catch (error) {
            deps.log?.('capture: background fallback failed', {
              err: error,
            });
          }
        }
        node.fills = assetId
          ? [{ type: 'image', assetId, scaleMode: 'fill' }]
          : [];
        warn(
          'STYLE_UNSUPPORTED',
          `Background paint imported as pixels; foreground layers stay editable`,
          layer.name,
        );
      }
      for (const fill of node.fills)
        if (fill.type === 'image') {
          if (!assets.some((a) => a.id === fill.assetId))
            fill.assetId =
              (await resolveAsset(fill.assetId)) ?? `missing:${index}`;
          const asset = assets.find((a) => a.id === fill.assetId);
          if (asset && /^data:image\/svg\+xml(?:[;,])/i.test(asset.dataUrl)) {
            const edge = Math.max(layer.rect.width, layer.rect.height);
            const key = `${asset.id}:${Math.ceil(edge)}`;
            if (!rasterizedSvg.has(key)) {
              const png = await withinMs(
                host.evaluate(rasterizeSvgFillInPage, {
                  dataUrl: asset.dataUrl,
                  edge: Math.max(1, Math.min(4096, Math.ceil(edge))),
                  timeoutMs: limits.maxEvaluateMs,
                }),
                limits.maxEvaluateMs,
                'rasterize SVG background',
              ).catch(() => null);
              rasterizedSvg.set(key, png ? keepAsset(layer.name, png) : null);
            }
            fill.assetId = rasterizedSvg.get(key) ?? `missing:${index}`;
          }
          if (fill.assetId.startsWith('missing:')) missingImages += 1;
          const background = paints.imageLayers.find(
            (image) => image.fill === fill,
          );
          const finalAsset = assets.find((asset) => asset.id === fill.assetId);
          if (
            background?.size === 'cover' &&
            finalAsset &&
            rect.width > 0 &&
            rect.height > 0
          ) {
            if (!imageSizes.has(finalAsset.id)) {
              if (isSafeRasterDataUrl(finalAsset.dataUrl)) {
                const meta = await host.imageSize(
                  finalAsset.dataUrl,
                  limits.maxSnapshotBytes / 4,
                );
                if (meta?.width && meta.height)
                  imageSizes.set(finalAsset.id, {
                    width: meta.width,
                    height: meta.height,
                  });
              }
            }
            const size = imageSizes.get(finalAsset.id);
            if (size) {
              const positionsX = splitCssList(
                layer.backgroundPositionX ?? '50%',
              );
              const positionsY = splitCssList(
                layer.backgroundPositionY ?? '50%',
              );
              fill.scaleMode = 'crop';
              fill.cropTransform = coverBackgroundCrop(
                rect,
                size,
                positionsX[background.index % positionsX.length] ?? '50%',
                positionsY[background.index % positionsY.length] ?? '50%',
              );
            }
          }
        }
      let graphicChildCount = 0;
      if (
        !rasterReason &&
        (node.kind === 'svg' || node.kind === 'image') &&
        layer.contentInset?.some((value) => value > 0)
      ) {
        const [top, right, bottom, left] = layer.contentInset;
        node = clipInOwnBox(node, rect, {
          x: left,
          y: top,
          width: Math.max(0, rect.width - left - right),
          height: Math.max(0, rect.height - top - bottom),
        });
        graphicChildCount = 1;
      }
      const borderCount = rasterReason ? 0 : appendBorders(node, layer);
      outputNodes += 1 + borderCount + graphicChildCount;
      if (outputNodes > limits.maxLayerNodes)
        throw new CaptureLimitError(
          `capture exceeded ${limits.maxLayerNodes} layer nodes including generated paints`,
        );
      parent.children.push(node);
      converted.set(index, node);
      ranks.set(node, { z: layer.zIndex, positioned: layer.positioned, index });
      if (viewport && node.kind === 'frame') {
        const world = worlds.get(parent);
        if (world) worlds.set(node, nodeWorld(node, world));
      }
    }
    // Siblings paint back-to-front: negative z, flow content, positioned auto/zero, positive z.
    for (const node of [root, ...converted.values()])
      if (node.kind === 'frame')
        node.children.sort((a, b) => {
          const x = ranks.get(a),
            y = ranks.get(b);
          if (!x || !y) return 0; // border fragments precede content
          const category = (v: typeof x) =>
            v.z < 0 ? 0 : v.z > 0 ? 3 : v.positioned ? 2 : 1;
          return category(x) - category(y) || x.z - y.z || x.index - y.index;
        });
    const picked =
      snapshot.rootLayer === null ? undefined : converted.get(snapshot.rootLayer);
    return {
      layerTree: {
        root: picked ? elementRoot(picked, root, snapshot.truncated) : root,
        assets,
      },
      warnings,
      nodeCount: picked ? outputNodes - 1 : outputNodes,
      missingImages,
    };
  } finally {
    await step(
      'release DOM capture',
      host.evaluate(releaseCaptureState, stateKey),
    ).catch(
      () => undefined,
    );
  }
}

/**
 * An element capture IS the picked element: its own radius, fills, strokes, effects and clip
 * are the root's, so no square of its colour sits behind its rounded corners and nothing
 * clips its shadow. It hangs from no parent any more, so it keeps no flow inside one; a
 * truncated element keeps the captured height and clips there, as a page does. An element
 * that cannot clip (an image, a raster region, an SVG, text) is cut by a frame of its own
 * box, so its pixels keep their full height under the cut instead of being squashed into it.
 */
function elementRoot(
  picked: WebImportLayerNode,
  holder: Extract<WebImportLayerNode, { kind: 'frame' }>,
  truncated: boolean,
): WebImportLayerNode {
  const { flow: _flow, ...own } = picked;
  if (!truncated) return own;
  const box = { ...own.rect, height: holder.rect.height };
  if (own.kind === 'frame') return { ...own, rect: box, clipsContent: true };
  return clipInOwnBox(own, box, {
    x: 0,
    y: 0,
    width: own.rect.width,
    height: own.rect.height,
  });
}

/**
 * `node` as a frame that is its box and clips its content: placement, paints, radius and
 * effects stay on the frame, so a shadow is not cut by the clip, and the content itself is
 * drawn at `content` inside it.
 */
function clipInOwnBox(
  node: WebImportLayerNode,
  box: WebImportLayerNode['rect'],
  content: WebImportLayerNode['rect'],
): Extract<WebImportLayerNode, { kind: 'frame' }> {
  const { name, layout, flow, textFlow, rotation, opacity, cornerRadius, fills, effects, strokes } =
    node;
  return {
    name,
    ...(layout ? { layout } : {}),
    ...(flow ? { flow } : {}),
    ...(textFlow ? { textFlow } : {}),
    rect: box,
    ...(rotation === undefined ? {} : { rotation }),
    opacity,
    cornerRadius,
    fills,
    ...(effects ? { effects } : {}),
    ...(strokes ? { strokes } : {}),
    kind: 'frame',
    clipsContent: true,
    children: [
      {
        ...node,
        rect: content,
        rotation: 0,
        opacity: 1,
        effects: [],
        fills: [],
        strokes: [],
        cornerRadius: 0,
        name: `${name} content`,
      },
    ],
  };
}

function appendBorders(node: WebImportLayerNode, layer: DomLayer): number {
  const borders = layer.borders;
  if (!borders.some((b) => b.width > 0 && b.style !== 'none')) return 0;
  if (
    borders.length === 4 &&
    borders.every(
      (b) =>
        b.width === borders[0]!.width &&
        b.color === borders[0]!.color &&
        b.style === 'solid',
    )
  ) {
    const color = parseColor(borders[0]!.color);
    if (color) node.strokes = [{ color, weight: borders[0]!.width }];
    return 0;
  }
  if (node.kind !== 'frame') return 0;
  const before = node.children.length;
  borders.forEach((border, side) => {
    const color = parseColor(border.color);
    if (!color || !border.width || border.style === 'none') return;
    const w = node.rect.width,
      h = node.rect.height,
      t = border.width;
    const rect = [
      { x: 0, y: 0, width: w, height: t },
      { x: w - t, y: 0, width: t, height: h },
      { x: 0, y: h - t, width: w, height: t },
      { x: 0, y: 0, width: t, height: h },
    ][side]!;
    node.children.push({
      kind: 'rect',
      name: `${node.name} border`,
      rect,
      opacity: 1,
      fills: [{ type: 'solid', color }],
      cornerRadius: 0,
    });
  });
  return node.children.length - before;
}

/**
 * Only PNG, JPEG, GIF and RIFF (WebP) payloads are handed to `host.imageSize`; anything else
 * (an SVG in particular) is never decoded for its dimensions. Reads the first 18 decoded bytes.
 */
function isSafeRasterDataUrl(dataUrl: string): boolean {
  const comma = dataUrl.indexOf(',');
  let head: string;
  try {
    head = atob(dataUrl.slice(comma + 1, comma + 1 + 24));
  } catch {
    return false;
  }
  const first = head.charCodeAt(0);
  return (
    first === 0x89 ||
    first === 0xff ||
    head.startsWith('GIF') ||
    head.startsWith('RIFF')
  );
}
