import {
  CaptureTimeoutError,
  type CaptureHost,
  type LoadedAssetKind,
  type LoadedStyleSheet,
  type VisualRegionRequest,
  type VisualRegionSession,
} from '../capture-host';
import {
  createCacheScope,
  type CacheScope,
  type CacheSlot,
} from '@repo/shared';
import { DEFAULT_CAPTURE_LIMITS, type CaptureLimits } from '../capture-limits';
import { fetchAssetInPage } from '../in-page/fetch-asset';
import { listProtectedStyleSheetUrls } from '../in-page/list-protected-style-sheets';
import { rasterHeaderSize } from '../raster-header-size';
import { extractCssImportUrls } from '../resources/css-import-urls';
import {
  isolateVisualRegion,
  shiftVisualRegion,
  visualRegionClip,
} from '../in-page/visual-region';
import {
  SWITCH_VISUAL_REGION_SCRIPT,
  RESTORE_VISUAL_REGION_SESSION_SCRIPT,
  type VisualRegionViewport,
} from '../in-page/visual-region-session';

/** The hidden capture session's command transport (Tauri `invoke` in the app). */
export type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

/** Native refused a result larger than the IPC cap (`capture-too-large`). */
export class CaptureTooLargeError extends Error {
  constructor() {
    super('the capture result exceeds the native transfer limit');
    this.name = 'CaptureTooLargeError';
  }
}

/**
 * Native's own cap on one `evaluate` (`MAX_EVALUATE_MS` in `capture_session.rs`). Each capture
 * step bounds itself well inside it; this only keeps a call from outliving the capture.
 */
const NATIVE_EVALUATE_MS = 120_000;

const NATIVE_KIND: Readonly<Record<LoadedAssetKind, string>> = {
  Image: 'image',
  Font: 'font',
  Stylesheet: 'stylesheet',
};

/**
 * A closure as native runs it: `await (source)(JSON.parse(argJson))`. esbuild's keepNames wraps
 * nested functions in `__name(...)`, a helper that lives in this module, not in the page; the
 * shim keeps it inside the serialized source (the server's `evaluateCaptureScript` does the same).
 */
function closureSource(fn: (arg: never) => unknown): string {
  return shimmed(fn.toString());
}

function shimmed(expression: string): string {
  return `((__name) => (${expression}))((target) => target)`;
}

/**
 * One region grab's opening call: the layout viewport and scroll the grab is framed in, read
 * before the region is isolated (`isolateVisualRegion`) in the same evaluation — one round trip
 * where reading and isolating would be two. Self-contained once composed: every function it
 * calls is spliced in as source.
 */
const MEASURE_AND_ISOLATE = `(arg) => {
  const viewport = {
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
    scrollX,
    scrollY,
  };
  const offset = (${isolateVisualRegion.toString()})(arg);
  return { ...viewport, offset };
}`;

/** Whether a fetched body's media type is one `kind` accepts (the native fetch's own rule). */
function acceptsKind(dataUrl: string, kind: LoadedAssetKind): boolean {
  const essence =
    /^data:([^;,]*)/i.exec(dataUrl)?.[1]?.trim().toLowerCase() ?? '';
  if (kind === 'Image') return essence.startsWith('image/');
  if (kind === 'Stylesheet') return essence === 'text/css';
  return (
    essence.startsWith('font/') ||
    [
      'application/font-woff',
      'application/font-woff2',
      'application/x-font-ttf',
      'application/x-font-otf',
      'application/vnd.ms-fontobject',
      'application/octet-stream',
    ].includes(essence)
  );
}

/** The bytes of a `data:` URL; throws when it is not a well-formed one. */
function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0)
    throw new Error('not a data URL');
  const payload = dataUrl.slice(comma + 1);
  if (!/;base64$/i.test(dataUrl.slice(0, comma)))
    return new TextEncoder().encode(decodeURIComponent(payload));
  return Uint8Array.from(atob(payload), (char) => char.charCodeAt(0));
}

/** Most stylesheet bodies one capture fetches, imports included. */
const MAX_STYLESHEETS = 64;

/**
 * Half a CSS px of the page's fractional layout: a rect that overshoots the viewport by less is
 * still in view. The same tolerance as native's `SNAPSHOT_SLACK`, which refuses anything more.
 */
const SNAPSHOT_SLACK = 0.5;

/**
 * Scrolls the page to a document point, instantly whatever the page's `scroll-behavior`: a
 * smooth scroll would still be under way when the tile is photographed. Self-contained: it is
 * serialized into the page.
 */
function scrollPageTo({ x, y }: { x: number; y: number }): void {
  scrollTo({ left: x, top: y, behavior: 'instant' });
}

/**
 * Puts the page's scroll back where a region grab found it — instantly, so it is back when the
 * grab answers — and issues no scroll when nothing moved it. Self-contained: it is serialized
 * into the page.
 */
function restoreScroll({ x, y }: { x: number; y: number }): void {
  if (scrollX !== x || scrollY !== y)
    scrollTo({ left: x, top: y, behavior: 'instant' });
}

/** Rasters the host composes regions from; injected so it can be exercised without a browser. */
export interface RegionRaster {
  /** Pixel size of a PNG data URL. */
  size(dataUrl: string): Promise<{ width: number; height: number }>;
  /** Draws each tile at its pixel offset on a transparent canvas, as a PNG data URL. */
  compose(
    width: number,
    height: number,
    tiles: readonly { dataUrl: string; x: number; y: number }[],
  ): Promise<string>;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

/** `RegionRaster` on the web platform: ImageBitmap decoding and an OffscreenCanvas. */
export const browserRegionRaster: RegionRaster = {
  async size(dataUrl) {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  },
  async compose(width, height, tiles) {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas unavailable');
    for (const tile of tiles) {
      const bitmap = await createImageBitmap(
        await (await fetch(tile.dataUrl)).blob(),
      );
      context.drawImage(bitmap, tile.x, tile.y);
      bitmap.close();
    }
    return blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
  },
};

export interface WebViewCaptureHostOptions {
  /** The limits the capture runs under; the same object passed to `capturePage`. */
  limits?: CaptureLimits;
  raster?: RegionRaster;
}

/**
 * `CaptureHost` over one hidden WebView capture session, reached through an injected command
 * transport (`invoke`; Tauri's in `apps/native`, whose session is `capture_session.rs`):
 * closures run in the session's isolated content world, regions are snapshotted from its
 * viewport, and an asset is read in the page first (WebKit's cache, the page's credentials)
 * and only then fetched natively with the profile's cookies. Opening and closing the session
 * is the caller's business.
 */
export function createWebViewCaptureHost(
  invoke: NativeInvoke,
  sessionId: string,
  normalizeFont: CaptureHost['normalizeFont'],
  {
    limits = DEFAULT_CAPTURE_LIMITS,
    raster = browserRegionRaster,
  }: WebViewCaptureHostOptions = {},
): CaptureHost {
  let n = 0;
  const evaluateTimeoutMs = Math.min(limits.maxCaptureMs, NATIVE_EVALUATE_MS);

  const evaluateSource = async <R>(
    source: string,
    arg: unknown,
  ): Promise<R> => {
    let json: unknown;
    try {
      json = await invoke('capture_session_evaluate', {
        sessionId,
        source,
        argJson: JSON.stringify(arg) ?? 'null',
        timeoutMs: evaluateTimeoutMs,
      });
    } catch (cause) {
      if (cause === 'evaluate-timeout')
        throw new CaptureTimeoutError(
          'a page evaluation exceeded its deadline',
        );
      if (cause === 'capture-too-large') throw new CaptureTooLargeError();
      throw cause instanceof Error ? cause : new Error(String(cause));
    }
    if (typeof json !== 'string')
      throw new Error('evaluate-failed:the result is not JSON');
    return JSON.parse(json) as R;
  };
  const evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> =>
    evaluateSource<Awaited<R>>(
      closureSource(fn as (arg: never) => unknown),
      arg,
    );

  /**
   * The page's own fetch: a same-origin or CORS asset comes from WebKit's cache with the page's
   * credentials and costs no IPC. It gets half the step's budget so a stalled one still leaves
   * the native fetch room inside the caller's `maxEvaluateMs` guard.
   */
  const readInPage = async (
    url: string,
    kind: LoadedAssetKind,
  ): Promise<string | null> => {
    try {
      const dataUrl = await evaluate(fetchAssetInPage, {
        url,
        cap: limits.maxSingleResourceBytes,
        timeout: Math.max(1, Math.floor(limits.maxEvaluateMs / 2)),
      });
      return typeof dataUrl === 'string' && acceptsKind(dataUrl, kind)
        ? dataUrl
        : null;
    } catch {
      return null;
    }
  };

  const readLoadedAsset = async (
    url: string,
    kind: LoadedAssetKind,
  ): Promise<string | null> => {
    const inPage = await readInPage(url, kind);
    if (inPage) return inPage;
    try {
      const dataUrl = await invoke('capture_session_fetch', {
        sessionId,
        url,
        kind: NATIVE_KIND[kind],
      });
      return typeof dataUrl === 'string' && dataUrl ? dataUrl : null;
    } catch {
      return null;
    }
  };

  const newStateKey = () =>
    `__crystalCapture_${Date.now().toString(36)}_${n++}`;
  interface RegionSessionState {
    savedKey: string;
    active: boolean;
    disposed: boolean;
    scroll: { x: number; y: number } | null;
    scope: CacheScope;
    viewport: CacheSlot<VisualRegionViewport | null>;
  }
  const captureRegion = async (
    { stateKey, index, documentRect, backgroundOnly }: VisualRegionRequest,
    session?: RegionSessionState,
  ): Promise<string | null> => {
    if (session?.disposed) throw new Error('Visual region session is disposed');
    const framed = visualRegionClip(documentRect);
    if (!framed) return null;
    const { clip, padLeft, padTop } = framed;
    const budget = limits.maxSnapshotBytes;
    // Even at one device pixel per CSS px the region would not fit the pixel budget.
    if ((clip.width + padLeft) * (clip.height + padTop) * 4 > budget)
      return null;
    const savedKey = session?.savedKey ?? `${stateKey}_styles`;
    // Native snapshots only what is in the viewport, so a larger region is tiled — in the
    // layout viewport, which a classic scrollbar would leave narrower than the window. The
    // scroll is read in the same call: a grab leaves the page scrolled where it found it.
    let viewport:
      | { width: number; height: number; scrollX: number; scrollY: number }
      | undefined;
    const revision = session?.scope.capture();
    try {
      if (session) session.active = true;
      // The session is never shown, so the page may be restyled to isolate the region.
      const { offset = { x: 0, y: 0 }, ...measured } = await evaluateSource<{
        width: number;
        height: number;
        scrollX: number;
        scrollY: number;
        offset?: { x: number; y: number };
      }>(shimmed(session ? SWITCH_VISUAL_REGION_SCRIPT : MEASURE_AND_ISOLATE), {
        stateKey,
        savedKey,
        index,
        backgroundOnly,
        ...(session ? { layoutViewport: true } : {}),
        ...(session ? { capturedViewport: session.viewport.current } : {}),
      });
      viewport = measured;
      // Rebase only the pixel source; the editable image keeps its captured box.
      clip.x += offset.x;
      clip.y += offset.y;
      if (session) {
        if (!session.scope.isCurrent(revision!))
          throw new Error('Visual region session is disposed');
        session.viewport.current = viewport;
        session.scroll = { x: viewport.scrollX, y: viewport.scrollY };
      }
      const view = viewport;
      const tileWidth = Math.floor(view.width);
      const tileHeight = Math.floor(view.height);
      if (!(tileWidth > 0 && tileHeight > 0)) return null;
      const tiles: {
        dataUrl: string;
        x: number;
        y: number;
        width: number;
      }[] = [];
      // Native photographs only the viewport, at the page's own scroll, and never scrolls. A
      // tile out of view is brought under it by shifting the region element alone; a region
      // whose layout that shift would change is scrolled to instead (and the scroll put back).
      const inView = (rect: typeof clip) =>
        rect.x - view.scrollX >= -SNAPSHOT_SLACK &&
        rect.y - view.scrollY >= -SNAPSHOT_SLACK &&
        rect.x + rect.width - view.scrollX <= view.width + SNAPSHOT_SLACK &&
        rect.y + rect.height - view.scrollY <= view.height + SNAPSHOT_SLACK;
      let placement: 'laid-out' | 'shifted' | 'scrolled' = 'laid-out';
      for (let y = clip.y; y < clip.y + clip.height; y += tileHeight)
        for (let x = clip.x; x < clip.x + clip.width; x += tileWidth) {
          const rect = {
            x,
            y,
            width: Math.min(tileWidth, clip.x + clip.width - x),
            height: Math.min(tileHeight, clip.y + clip.height - y),
          };
          let grab = rect;
          if (placement !== 'scrolled' && inView(rect)) {
            if (placement === 'shifted')
              await evaluate(shiftVisualRegion, {
                stateKey,
                index,
                savedKey,
                dx: 0,
                dy: 0,
              });
            placement = 'laid-out';
          } else if (
            placement !== 'scrolled' &&
            (await evaluate(shiftVisualRegion, {
              stateKey,
              index,
              savedKey,
              dx: view.scrollX - rect.x,
              dy: view.scrollY - rect.y,
            }))
          ) {
            placement = 'shifted';
            grab = { ...rect, x: view.scrollX, y: view.scrollY };
          } else {
            placement = 'scrolled';
            await evaluate(scrollPageTo, { x: rect.x, y: rect.y });
          }
          const dataUrl = await invoke('capture_session_snapshot', {
            sessionId,
            rect: grab,
          });
          // A missing tile would leave a hole in the region: no pixels at all instead.
          if (typeof dataUrl !== 'string' || !dataUrl) return null;
          tiles.push({
            dataUrl,
            x: x - clip.x,
            y: y - clip.y,
            width: rect.width,
          });
        }
      if (tiles.length === 1 && !padLeft && !padTop) return tiles[0]!.dataUrl;
      // Snapshots are in device pixels; the first tile says how many per CSS px.
      const first = tiles[0]!;
      const scale = (await raster.size(first.dataUrl)).width / first.width;
      const width = Math.round((padLeft + clip.width) * scale);
      const height = Math.round((padTop + clip.height) * scale);
      if (!(scale > 0) || width * height * 4 > budget) return null;
      return await raster.compose(
        width,
        height,
        tiles.map((tile) => ({
          dataUrl: tile.dataUrl,
          x: Math.round((padLeft + tile.x) * scale),
          y: Math.round((padTop + tile.y) * scale),
        })),
      );
    } finally {
      // An isolation that failed part-way still restores what it touched; a scroll never read
      // was never moved.
      if (session) {
        if (viewport && !session.disposed)
          await evaluate(restoreScroll, {
            x: viewport.scrollX,
            y: viewport.scrollY,
          }).catch(() => undefined);
      } else {
        await evaluateSource(shimmed(RESTORE_VISUAL_REGION_SESSION_SCRIPT), {
          savedKey,
          scroll: viewport
            ? { x: viewport.scrollX, y: viewport.scrollY }
            : null,
        }).catch(() => undefined);
      }
    }
  };

  const createVisualRegionSession = (): VisualRegionSession => {
    // One original viewport per extraction transaction; the host never resizes and every grab
    // restores its scroll. Disposal invalidates it before any pending evaluation may publish.
    const scope = createCacheScope();
    const session: RegionSessionState = {
      savedKey: `${newStateKey()}_styles`,
      active: false,
      disposed: false,
      scroll: null,
      scope,
      viewport: scope.slot<VisualRegionViewport | null>(null),
    };
    return {
      capture: (request) => captureRegion(request, session),
      async dispose({ nextViewport } = {}) {
        if (session.disposed) return;
        session.disposed = true;
        session.scope.dispose();
        if (!session.active && !nextViewport) return;
        await evaluateSource(shimmed(RESTORE_VISUAL_REGION_SESSION_SCRIPT), {
          savedKey: session.savedKey,
          scroll: session.scroll,
          nextViewport,
        }).catch(() => undefined);
      },
    };
  };
  return {
    newStateKey,
    evaluate,
    // Both reads are bounded (the page fetch by its timeout, native by the session's call
    // timeout) and swallow their failures; this port never rejects.
    readLoadedAsset,
    async readStyleSheets() {
      // The page reads every stylesheet whose CSSOM it may — imported ones too — so only the
      // sheets whose rules it cannot read, at any import depth, need their bodies fetched.
      const listed = await evaluate(listProtectedStyleSheetUrls, undefined);
      // A fetched body's own imports are invisible to the page (its rules are unreadable), so
      // they are followed here; the page's collector parses each body without its imports.
      const queue = [...listed];
      const visited = new Set(queue);
      const sheets: LoadedStyleSheet[] = [];
      let total = 0;
      for (let at = 0; at < queue.length && at < MAX_STYLESHEETS; at++) {
        const url = queue[at]!;
        const dataUrl = await readLoadedAsset(url, 'Stylesheet');
        if (!dataUrl) continue;
        let bytes: Uint8Array;
        let text: string;
        try {
          bytes = dataUrlBytes(dataUrl);
          text = new TextDecoder().decode(bytes);
        } catch {
          continue; // A malformed body is one missing sheet, not a failed capture.
        }
        // Like the server: a sheet past the budget is skipped, and smaller ones still fit.
        if (total + bytes.byteLength > limits.maxTotalAssetBytes) continue;
        total += bytes.byteLength;
        sheets.push({ url, text });
        for (const href of extractCssImportUrls(text, MAX_STYLESHEETS)) {
          try {
            const imported = new URL(href, url).href;
            if (!visited.has(imported)) {
              visited.add(imported);
              queue.push(imported);
            }
          } catch {
            // An unparsable import names nothing to fetch.
          }
        }
      }
      return sheets;
    },
    captureVisualRegion: (request) => captureRegion(request),
    createVisualRegionSession,
    normalizeFont,
    async imageSize(dataUrl, maxPixels) {
      try {
        // The page chose these bytes: refuse a declared size past the budget, or one that
        // cannot be read, before anything decodes them in this process.
        const declared = rasterHeaderSize(dataUrlBytes(dataUrl));
        if (!declared || declared.width * declared.height > maxPixels)
          return null;
        const bitmap = await createImageBitmap(
          await (await fetch(dataUrl)).blob(),
        );
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return size.width * size.height > maxPixels ? null : size;
      } catch {
        return null;
      }
    },
  };
}
