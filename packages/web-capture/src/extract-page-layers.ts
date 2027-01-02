import {
  backgroundImagePosition,
  containedBackgroundImage,
  coverBackgroundCrop,
  explicitBackgroundImageSize,
  usedBackgroundImageSize,
  type BackgroundImageSize,
} from './css-background-image';
import {
  WebImportLayerNodeSchema,
  type CaptureWarning,
  type WebImportAsset,
  type WebImportLayerNode,
  type WebImportLayerTree,
} from '@repo/api-contracts';
import {
  CaptureLimitError,
  CaptureTimeoutError,
  type CaptureHost,
  type VisualRegionRequest,
  type VisualRegionSession,
} from './capture-host';
import { withinMs } from './capture-deadline';
import type { DomLayer } from './dom-snapshot';
import { measureDomSnapshot } from './measure-dom-snapshot';
import { captureCssStates } from './capture-css-states';
import {
  collectSourceFontFaces,
  MAX_SOURCE_FONT_FACES,
  type SourceFontFace,
} from './fonts/source-font-faces';
import {
  createCaptureImageReader,
  type CaptureImageReader,
} from './resources/image-resource-reader';
import { naturalImageSizeInPage } from './in-page/natural-image-size';
import { rasterizeSvgFillInPage } from './in-page/rasterize-svg-fill';
import { releaseCaptureState } from './in-page/release-state';
import { scrollCaptureViewport } from './in-page/scroll-viewport';
import {
  parseBackground,
  parseBoxShadows,
  parseFilterEffects,
  splitCssList,
} from './css-paints';
import { cssToRgba } from '@repo/paint';
import { imageAssetCharacterLimit, type CaptureLimits } from './capture-limits';
import { nodeWorld, paintsInViewport } from './pipeline/clip-editable-layers';
import { transformAffine, type Affine2D } from '@repo/engine/geometry';

export interface PageLayerExtractionV1 {
  readonly layerTree: WebImportLayerTree;
  readonly warnings: CaptureWarning[];
  readonly nodeCount: number;
  /** Image layers and image fills left without pixels after every fallback. */
  readonly missingImages: number;
  /** Source metadata read before raster isolation; font embedding needs no later DOM read. */
  sourceFontFaces?: SourceFontFace[];
}

export interface ExtractPageLayersDeps {
  readonly limits: CaptureLimits;
  readonly signal?: AbortSignal;
  /** `false`: scroll components are observed without clicking their controls. */
  readonly probeControls?: boolean;
  readonly pageHeight?: number;
  /** `globalThis` key holding the element to capture; absent = the whole document body. */
  readonly rootKey?: string;
  readonly identityKey?: string;
  readonly log?: (event: string, details: Record<string, unknown>) => void;
  /**
   * The one viewport the caller keeps of this extraction, in the root's own space: a scroll
   * state is pruned to it (`pruneViewport`) and nothing outside survives. A layer that is a
   * leaf (a region captured as pixels, or an image) whose own box paints wholly outside it is
   * then not photographed or read, since its node is about to be dropped. Absent, everything is.
   */
  readonly viewport?: { x: number; y: number; width: number; height: number };
  /** Native scroll owners keep their complete editable content, including offscreen assets. */
  readonly retainSourceSubtrees?: readonly number[];
  /** Caller-owned next scene; move there while the final raster is still isolated. */
  readonly nextViewport?: { x: number; y: number };
}

export function dataUrlPayloadBytes(url: string): number {
  const comma = url.indexOf(',');
  if (comma < 0) return url.length;
  const payload = url.length - comma - 1;
  return /;base64$/i.test(url.slice(0, comma))
    ? Math.floor((payload * 3) / 4)
    : payload;
}

/** Explicit CSS pixels may stretch an image independently on both axes. */
function backgroundCrop(
  { width, height }: { width: number; height: number },
  box: { width: number; height: number },
  scale: number,
  x: string,
  y: string,
): [number, number, number, number, number, number] | null {
  const left = backgroundImagePosition(x, box.width - width, scale);
  const top = backgroundImagePosition(y, box.height - height, scale);
  if (
    ![width, height, left, top].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    left > 0 ||
    top > 0 ||
    left + width < box.width ||
    top + height < box.height
  )
    // Native crop clamps to the source image. A gap or repeated image instead
    // needs the background-only raster, or clamping would stretch its pixels.
    return null;
  return [
    box.width / width,
    0,
    left === 0 ? 0 : -left / width,
    0,
    box.height / height,
    top === 0 ? 0 : -top / height,
  ];
}

/** Loaded page -> rendered DOM -> editable source tree. Bounds remain in the browser's CSS pixels. */
export async function extractPageLayers(
  host: CaptureHost,
  deps: ExtractPageLayersDeps,
): Promise<PageLayerExtractionV1> {
  const { limits, signal } = deps;
  signal?.throwIfAborted();
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, limits.maxEvaluateMs, label);
  const stateKey = host.newStateKey();
  let imageReader: CaptureImageReader | undefined;
  let visualRegions: VisualRegionSession | undefined;
  let completed = false;
  const captureRegion = (request: VisualRegionRequest) => {
    visualRegions ??= host.createVisualRegionSession?.();
    return visualRegions
      ? visualRegions.capture(request)
      : host.captureVisualRegion(request);
  };
  try {
    const snapshot = await measureDomSnapshot(
      host,
      {
        maxNodes: Math.max(0, limits.maxLayerNodes - 1),
        maxDepth: limits.maxLayerDepth,
        maxSnapshotBytes: limits.maxSnapshotBytes,
        maxHeight: deps.pageHeight ?? limits.maxPageHeight,
        stateKey,
        ...(deps.rootKey ? { rootKey: deps.rootKey } : {}),
        ...(deps.identityKey ? { identityKey: deps.identityKey } : {}),
        ...(deps.viewport ? { viewport: deps.viewport } : {}),
        ...(host.capturesPixels === false ? { withoutPixels: true } : {}),
      },
      limits.maxCaptureMs,
      limits.maxEvaluateMs,
      deps.signal,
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
    const sourceStyleSheets = await step(
      'read source stylesheets',
      host.readStyleSheets(),
    ).catch((error: unknown) => {
      if (!(error instanceof CaptureTimeoutError)) throw error;
      warn(
        'EXTRACTOR_PARTIAL',
        'Source stylesheet metadata exceeded its time budget',
        'CSS interactions and fonts',
      );
      return [];
    });
    const fontFamilies = [
      ...new Set(
        snapshot.layers.flatMap(
          (layer) =>
            layer.text?.fontFamily
              .split(',')
              .map((family) => family.trim().replace(/^["']|["']$/g, '')) ?? [],
        ),
      ),
    ];
    const sourceFontFaces = fontFamilies.length
      ? await step(
          'capture source font metadata',
          collectSourceFontFaces(
            host,
            sourceStyleSheets,
            fontFamilies,
            MAX_SOURCE_FONT_FACES,
          ),
        ).catch((error: unknown) => {
          if (
            error instanceof Error &&
            error.message.includes('CRYSTAL_CAPTURE_FONT_FACE_LIMIT')
          )
            throw new CaptureLimitError(
              'source font face metadata exceeded the design budget',
            );
          if (error instanceof CaptureTimeoutError) {
            warn(
              'EXTRACTOR_PARTIAL',
              'Source font metadata exceeded its time budget; editable text keeps its CSS font families',
              'Source fonts',
            );
            return [];
          }
          throw error;
        })
      : [];
    // Unfolded viewport scenes preserve their sampled pose. Discover declarative
    // interaction endpoints once on the original page, within a separate work cap.
    if (!deps.viewport) {
      const maxCssBytes = Math.min(
        limits.maxSingleResourceBytes,
        limits.maxNetworkBytes,
        1_000_000,
      );
      let cssBytes = 0;
      let cssBudgetExceeded = false;
      const cssStyleSheets = sourceStyleSheets.filter((sheet) => {
        // UTF-8 is never shorter than this UTF-16 code-unit count. Refuse large
        // bodies before allocating an encoded copy or serializing across a bridge.
        if (sheet.text.length + sheet.url.length > maxCssBytes - cssBytes) {
          cssBudgetExceeded = true;
          return false;
        }
        const bytes =
          new TextEncoder().encode(sheet.text).byteLength +
          new TextEncoder().encode(sheet.url).byteLength;
        if (bytes > maxCssBytes - cssBytes) {
          cssBudgetExceeded = true;
          return false;
        }
        cssBytes += bytes;
        return true;
      });
      if (cssBudgetExceeded)
        warn(
          'EXTRACTOR_PARTIAL',
          'Source CSS interaction stylesheet bodies exceeded the capture byte budget',
          'CSS interactions',
        );
      const css = await step(
        'capture explicit CSS states',
        host.evaluate(captureCssStates, {
          stateKey,
          styleSheets: cssStyleSheets,
          maxCssBytes,
          maxRules: 2000,
          maxScannedRules: 32_000,
          maxSelectors: 1000,
          maxSamples: Math.min(128, Math.floor(limits.maxSnapshotBytes / 2048)),
          maxMs: Math.min(500, limits.maxEvaluateMs / 20),
        }),
      );
      for (const captured of css.layers) {
        const layer = snapshot.layers[captured.index];
        if (!layer) continue;
        const states = captured.states.map(({ backgroundColor, ...state }) => {
          if (backgroundColor && layer.rasterReason) {
            captured.unsupported.push(
              'CSS state background color could not be applied to rasterized content',
            );
            return state;
          }
          const color = backgroundColor ? cssToRgba(backgroundColor) : null;
          if (backgroundColor && !color)
            captured.unsupported.push(
              'CSS state color format was not captured',
            );
          return { ...state, ...(color ? { backgroundColor: color } : {}) };
        });
        layer.interaction = {
          ...layer.interaction,
          ...(states.length ? { states } : {}),
          ...(captured.focusable ? { focusable: true } : {}),
          unsupported: [
            ...new Set([
              ...(layer.interaction?.unsupported ?? []),
              ...captured.unsupported,
            ]),
          ].slice(0, 8),
        };
      }
      for (const warning of css.warnings)
        warn('EXTRACTOR_PARTIAL', warning, 'CSS interactions');
    }
    const assets: WebImportAsset[] = [];
    const rasterizedSvg = new Map<string, string | null>(); // call-local, one raster per source and output size
    const placedBackgrounds = new Map<
      string,
      { assetId: string; width: number; height: number } | null
    >();
    const imageSizes = new Map<string, { width: number; height: number }>();
    const naturalSizes = new Map<
      string,
      Awaited<ReturnType<typeof naturalImageSizeInPage>>
    >(); // call-local, one reading per image
    const byUrl = new Map<string, string | null>(); // call-local memo; bounded by the captured node list
    const byDataUrl = new Map<string, string>(); // same body may arrive from different URLs
    const imageLimit = imageAssetCharacterLimit(limits);
    let assetBytes = 0;
    const keepAsset = (id: string, src: string): string | null => {
      const existing = byDataUrl.get(src);
      if (existing !== undefined) return existing;
      if (
        dataUrlPayloadBytes(src) > limits.maxImageBytes ||
        assetBytes + src.length > imageLimit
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
      byDataUrl.set(src, handle);
      return handle;
    };
    // Look ahead only for the complete extraction. Viewport captures decide visibility
    // through the converted ancestry before reading a leaf, so they keep demand-only reads.
    const readImages = createCaptureImageReader(
      host,
      limits,
      deps.viewport
        ? []
        : snapshot.layers.flatMap((layer) =>
            layer.kind === 'image' && !layer.rasterReason && layer.src
              ? [layer.src]
              : [],
          ),
      () => assetBytes < imageLimit,
    );
    imageReader = readImages;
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
      else if (assetBytes < imageLimit) src = await readImages.read(url);
      const id = src ? keepAsset(url, src) : null;
      byUrl.set(url, id);
      return id;
    };
    const resolveAsset = async (url: string): Promise<string | null> => {
      const id = await loadAsset(url);
      if (!id) warnImageUnavailable(url);
      return id;
    };
    const rasterizeSvg = (
      dataUrl: string,
      size: Pick<
        Parameters<typeof rasterizeSvgFillInPage>[0],
        'edge' | 'displaySize'
      >,
    ) =>
      step(
        'rasterize SVG background',
        host.evaluate(rasterizeSvgFillInPage, {
          dataUrl,
          ...size,
          timeoutMs: limits.maxEvaluateMs,
        }),
      ).catch(() => null);
    const naturalImageSize = async (url: string) => {
      let size = naturalSizes.get(url);
      if (size === undefined) {
        const source = url.startsWith('data:')
          ? url
          : await readImages.read(url);
        size = source
          ? await step(
              'measure background image',
              host.evaluate(naturalImageSizeInPage, {
                dataUrl: source,
                timeoutMs: limits.maxEvaluateMs,
              }),
            ).catch(() => null)
          : null;
        naturalSizes.set(url, size);
      }
      return size;
    };
    const readPlacedBackground = async (
      url: string,
      size: BackgroundImageSize,
      density: number,
      box: DomLayer['rect'],
      position: { x: string; y: string; scale: number },
      radius: DomLayer['radius'],
      name: string,
    ) => {
      const key = JSON.stringify([url, size.width, size.height, density]);
      const place = (image: { width: number; height: number }) =>
        containedBackgroundImage(
          box,
          size,
          image,
          position.x,
          position.y,
          position.scale,
          radius,
        );
      const previous = placedBackgrounds.get(key);
      if (previous !== undefined) {
        const rect = previous && place(previous);
        return previous && rect ? { assetId: previous.assetId, rect } : null;
      }
      const source = url.startsWith('data:') ? url : await readImages.read(url);
      let prepared = null;
      if (source && dataUrlPayloadBytes(source) <= limits.maxImageBytes) {
        if (/^data:image\/svg\+xml(?:[;,])/i.test(source))
          prepared = await rasterizeSvg(source, {
            displaySize: { ...size, density },
          });
        else if (isSafeRasterDataUrl(source)) {
          const dimensions =
            size.width !== null && size.height !== null
              ? { width: size.width, height: size.height }
              : await host
                  .imageSize(source, limits.maxSnapshotBytes / 4)
                  .catch(() => null);
          if (dimensions) prepared = { dataUrl: source, ...dimensions };
        }
      }
      if (!prepared) {
        placedBackgrounds.set(key, null);
        return null;
      }
      const rect = place(prepared);
      if (!rect) return null;
      const assetId = keepAsset(name, prepared.dataUrl);
      placedBackgrounds.set(
        key,
        assetId
          ? { assetId, width: prepared.width, height: prepared.height }
          : null,
      );
      return assetId ? { assetId, rect } : null;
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
              color: cssToRgba(snapshot.background) ?? {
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
      retained = false,
    ): boolean => {
      const world = viewport && worlds.get(parent);
      return (
        retained ||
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
    const retainedKeys = new Set(deps.retainSourceSubtrees ?? []);
    const retainedLayers = new Set<number>();
    for (let index = 0; index < snapshot.layers.length; index++) {
      signal?.throwIfAborted();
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
      const retained =
        retainedLayers.has(layer.parent) ||
        (layer.interaction?.sourceKey !== undefined &&
          retainedKeys.has(layer.interaction.sourceKey));
      if (retained) retainedLayers.add(index);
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
        { withoutPixels: host.capturesPixels === false },
      );
      const positionsX = splitCssList(layer.backgroundPositionX ?? '0%');
      const positionsY = splitCssList(layer.backgroundPositionY ?? '0%');
      const paintScale = layer.paintScale ?? 1;
      /** What a host without pixels cannot place, and so leaves out. */
      const unplaced = new Set<unknown>();
      let placedSize: BackgroundImageSize | null = null;
      for (const background of paints.imageLayers) {
        if (['cover', 'contain'].includes(background.size)) continue;
        const isAuto = ['auto', 'auto auto'].includes(background.size);
        let size: BackgroundImageSize | null;
        if (host.capturesPixels === false) {
          const natural = background.size.includes('auto')
            ? await naturalImageSize(background.fill.assetId)
            : null;
          // One that cannot be read is reported missing with the other images.
          if (isAuto && !natural) continue;
          size = usedBackgroundImageSize(
            background.size,
            layer.backgroundPlacement?.fragment ?? rect,
            natural,
            paintScale,
          );
        } else {
          if (isAuto) continue;
          size = explicitBackgroundImageSize(background.size, paintScale);
        }
        placedSize = size;
        const crop =
          size?.width && size.height
            ? backgroundCrop(
                { width: size.width, height: size.height },
                rect,
                paintScale,
                positionsX[background.index % positionsX.length] ?? '0%',
                positionsY[background.index % positionsY.length] ?? '0%',
              )
            : null;
        if (crop) {
          background.fill.scaleMode = 'crop';
          background.fill.cropTransform = crop;
        } else {
          paints.unsupported.push(
            `Background image size or position: ${background.size}`,
          );
          if (host.capturesPixels === false) unplaced.add(background.fill);
        }
      }
      const color = cssToRgba(layer.backgroundColor);
      const fills: WebImportLayerNode['fills'] = [
        ...(color && color.a > 0 ? [{ type: 'solid' as const, color }] : []),
        ...paints.fills.filter((fill) => !unplaced.has(fill)),
      ];
      const effects = [
        ...parseBoxShadows(layer.boxShadow),
        ...(
          [
            ['layer-blur', layer.filter],
            ['background-blur', layer.backdropFilter],
          ] as const
        ).flatMap(([type, value]) =>
          // Where a photograph is possible, any other filter is in its pixels.
          host.capturesPixels === false || /^blur\([\d.]+px\)$/.test(value)
            ? parseFilterEffects(value, type)
            : [],
        ),
      ];
      for (const effect of effects) {
        const scale = layer.paintScale ?? 1;
        effect.blur *= scale;
        if ('offset' in effect) {
          effect.offset.x *= scale;
          effect.offset.y *= scale;
          effect.spread *= scale;
        }
      }
      const base = {
        name: layer.name,
        ...(layer.interaction ? { interaction: layer.interaction } : {}),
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
      if (layer.droppedEffect)
        warn(
          'STYLE_UNSUPPORTED',
          `${layer.droppedEffect} dropped; the layer stays editable`,
          layer.name,
        );
      const rasterReason = layer.rasterReason;
      if (rasterReason) {
        let assetId = `missing:${index}`;
        if (
          assetBytes < imageLimit &&
          kept(parent, { rect, rotation: base.rotation, effects: [] }, retained)
        ) {
          try {
            const src = await captureRegion({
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
            color: cssToRgba(text.color) ?? { r: 0, g: 0, b: 0, a: 1 },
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
            ...(text.textAlign ? { textAlign: text.textAlign } : {}),
          },
        };
        const strokeColor = text.stroke && cssToRgba(text.stroke.color);
        if (text.stroke && strokeColor)
          node.strokes = [
            {
              color: strokeColor,
              weight: text.stroke.width,
              position: 'center',
            },
          ];
      } else if (layer.kind === 'svg')
        node = { ...base, kind: 'svg', svg: layer.svg ?? '' };
      else if (layer.kind === 'image') {
        // An image the caller's viewport drops is never read; nothing of it reaches the tree.
        const read = kept(parent, base, retained);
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
      let graphicChildCount = 0;
      const background = paints.imageLayers[0];
      const placement = layer.backgroundPlacement;
      if (
        node.kind === 'frame' &&
        !rasterReason &&
        placement &&
        paints.unsupported.length === 1 &&
        paints.fills.length === 1 &&
        paints.imageLayers.length === 1 &&
        background &&
        kept(parent, node, retained)
      ) {
        const scale = paintScale;
        const size = placedSize;
        if (size) {
          const box = placement.fragment ?? { ...rect, x: 0, y: 0 };
          const image = await readPlacedBackground(
            background.fill.assetId,
            size,
            placement.pixelRatio,
            box,
            { x: positionsX[0] ?? '0%', y: positionsY[0] ?? '0%', scale },
            layer.radius,
            layer.name,
          );
          if (image) {
            node.fills = node.fills.filter((fill) => fill.type !== 'image');
            node.children.push({
              kind: 'image',
              name: `${layer.name} background`,
              rect: {
                ...image.rect,
                x: image.rect.x + box.x,
                y: image.rect.y + box.y,
              },
              assetId: image.assetId,
              imageFit: 'fill',
              opacity: 1,
              cornerRadius: 0,
              fills: [],
              flow: {
                participation: 'absolute',
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
              },
            });
            graphicChildCount += 1;
            paints.unsupported.pop();
          }
        }
      }
      if (paints.unsupported.length && !rasterReason) {
        let assetId: string | null = null;
        if (
          assetBytes < imageLimit &&
          // Keep the frame and visible descendants; only its own paint needs a raster.
          kept(parent, node, retained)
        ) {
          try {
            const src = await captureRegion({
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
        // A host without pixels keeps the paint it can express.
        if (assetId || host.capturesPixels !== false)
          node.fills = assetId
            ? [{ type: 'image', assetId, scaleMode: 'fill' }]
            : [];
        warn(
          'STYLE_UNSUPPORTED',
          host.capturesPixels === false
            ? `Background paint partly dropped; the layer stays editable`
            : `Background paint imported as pixels; foreground layers stay editable`,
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
              const png = await rasterizeSvg(asset.dataUrl, {
                edge: Math.max(1, Math.min(4096, Math.ceil(edge))),
              });
              rasterizedSvg.set(
                key,
                png ? keepAsset(layer.name, png.dataUrl) : null,
              );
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
        graphicChildCount += 1;
      }
      const borderCount = rasterReason
        ? 0
        : appendBorders(node, layer, host.capturesPixels === false);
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
      snapshot.rootLayer === null
        ? undefined
        : converted.get(snapshot.rootLayer);
    const result: PageLayerExtractionV1 = {
      layerTree: {
        root: picked ? elementRoot(picked, root, snapshot.truncated) : root,
        assets,
      },
      warnings,
      nodeCount: picked ? outputNodes - 1 : outputNodes,
      missingImages,
      sourceFontFaces,
    };
    completed = true;
    return result;
  } finally {
    imageReader?.dispose();
    await step(
      'release DOM capture',
      host.evaluate(releaseCaptureState, stateKey),
    ).catch(() => undefined);
    // The saved style map owns its element references. Release the snapshot while still isolated,
    // then restore as the final page task, so cleanup cannot trigger a full-page canvas readback.
    const nextViewport = completed ? deps.nextViewport : undefined;
    if (visualRegions)
      await visualRegions
        .dispose(nextViewport ? { nextViewport } : undefined)
        .catch(() => undefined);
    else if (nextViewport)
      await step(
        'position next capture viewport',
        host.evaluate(scrollCaptureViewport, nextViewport),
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
  const {
    name,
    layout,
    flow,
    textFlow,
    interaction,
    rotation,
    opacity,
    cornerRadius,
    fills,
    effects,
    strokes,
  } = node;
  return {
    name,
    ...(layout ? { layout } : {}),
    ...(flow ? { flow } : {}),
    ...(textFlow ? { textFlow } : {}),
    ...(interaction ? { interaction } : {}),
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
        interaction: undefined,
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

/** A CSS line style as a stroke's; any other than these two is drawn solid. */
function strokeStyle(style: string): { style?: 'dashed' | 'dotted' } {
  return style === 'dashed' || style === 'dotted' ? { style } : {};
}

/**
 * The borders as a stroke, or as one strip a side when they differ. `styled`: also carry the
 * outline and a dashed or dotted line, which only the hosts without pixels report.
 */
function appendBorders(
  node: WebImportLayerNode,
  layer: DomLayer,
  styled: boolean,
): number {
  const borders = layer.borders;
  const outlineColor = layer.outline && cssToRgba(layer.outline.color);
  if (layer.outline && outlineColor)
    node.strokes = [
      {
        color: outlineColor,
        weight: layer.outline.width,
        position: 'outside',
        ...strokeStyle(layer.outline.style),
      },
    ];
  if (!borders.some((b) => b.width > 0 && b.style !== 'none')) return 0;
  if (
    borders.length === 4 &&
    borders.every(
      (b) =>
        b.width === borders[0]!.width &&
        b.color === borders[0]!.color &&
        b.style === borders[0]!.style &&
        (b.style === 'solid' ||
          (styled && ['dashed', 'dotted'].includes(b.style))),
    )
  ) {
    const color = cssToRgba(borders[0]!.color);
    if (color)
      node.strokes = [
        ...(node.strokes ?? []),
        {
          color,
          weight: borders[0]!.width,
          ...strokeStyle(borders[0]!.style),
        },
      ];
    return 0;
  }
  if (node.kind !== 'frame') return 0;
  const before = node.children.length;
  borders.forEach((border, side) => {
    const color = cssToRgba(border.color);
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
