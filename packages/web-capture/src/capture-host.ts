import type { DomLayer } from './dom-snapshot';
import type {
  NormalizedFont,
  NormalizeFontRequest,
  OnFontLost,
} from './fonts/font-normalizer';

/** The kinds of response a host can hand back from what the page already loaded. */
export type LoadedAssetKind = 'Image' | 'Font' | 'Stylesheet';

/** A stylesheet body the page loaded, with the URL its relative references resolve against. */
export interface LoadedStyleSheet {
  url: string;
  text: string;
}

/**
 * Everything `capturePage` needs from a browser driver. Playwright (server) and a hidden
 * WKWebView (native) each implement it; the capture step sequence stays host-agnostic.
 * Launching, navigating and tearing the page down are the host's own business.
 */
export interface CaptureHost {
  /** A fresh `globalThis` slot name for this capture's in-page state. */
  newStateKey(): string;
  /**
   * Run a self-contained (`fn.toString()`-serializable) closure in the page and await its
   * JSON result. The closure may be async; it must not reference anything outside itself.
   */
  evaluate<A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>>;
  /**
   * Pixels for one layer region, as a data URL. Hosts isolate the region with
   * `isolateVisualRegion` / `restoreVisualRegion` around their pixel grab and frame it with
   * `visualRegionClip`. A grab leaves the page as it found it, on every path: its styles
   * restored, and its scroll where it was; a host may scroll while grabbing, but must put the
   * scroll back before it answers, since the rest of the capture reads the page from there.
   */
  captureVisualRegion(request: VisualRegionRequest): Promise<string | null>;
  /**
   * Optional scoped raster transaction. Sequential grabs may leave one region isolated between
   * calls, so switching regions never paints the complete page in between. The caller must
   * dispose before measuring another page state; disposal restores every style and scroll,
   * or hands the viewport to an explicitly planned next scene in the same page task.
   * One session owns one original viewport: its host keeps the window size fixed and each grab
   * restores that scroll. Its viewport record is invalidated on disposal, never shared with the
   * next page/state/session. Calls are sequential; a caller must not resize or scroll in between.
   */
  createVisualRegionSession?(): VisualRegionSession;
  /**
   * Response bytes the page already loaded (or the host can fetch for it), as a data URL.
   * Resolves `null` when unavailable, never rejects, and bounds its own work. Callers still
   * guard it with `maxEvaluateMs`, so a host that breaks the contract costs one missing asset.
   */
  readLoadedAsset(url: string, kind: LoadedAssetKind): Promise<string | null>;
  /** Stylesheet bodies the page loaded, including ones whose CSSOM is cross-origin protected. */
  readStyleSheets(): Promise<readonly LoadedStyleSheet[]>;
  /**
   * Font bytes → renderer-ready TrueType/OpenType (see `createFontNormalizer`). `signal` aborts
   * when the capture no longer wants the answer (its font step timed out, or the capture ended);
   * a host may stop the work then, or ignore it: the capture discards the answer either way.
   * `onLost` is told why a font is answered `null`; the capture's warning repeats it.
   */
  normalizeFont(
    bytes: Uint8Array,
    request: NormalizeFontRequest,
    options?: { signal?: AbortSignal; onLost?: OnFontLost },
  ): Promise<NormalizedFont | null>;
  /** Pixel dimensions of a raster data URL, or null when it cannot be read within `maxPixels`. */
  imageSize(
    dataUrl: string,
    maxPixels: number,
  ): Promise<{ width: number; height: number } | null>;
  /**
   * How the host's engine weighs a `@font-face` that declares no `font-weight` when it decides
   * whether to synthesize bold. `'font-range'` takes the font's own `wght` range, as CSS Fonts 4
   * `auto` says: Chromium draws a variable face's real 600 instead of faking one. `'normal'`
   * treats the face as 400: WebKit synthesizes a bold over that real instance. MEASURED with
   * variable Inter at 600 and 48px: Chromium 407.3px wide (the real 600's width), WebKit 428.6.
   * Omitted means `'normal'`: an engine nobody has measured is warned about rather than trusted.
   */
  readonly fontFaceAutoWeight?: 'font-range' | 'normal';
  /**
   * `false` when the host cannot photograph the page (a sandboxed iframe). The capture then never
   * trades a subtree for pixels: an effect it cannot draw is dropped with a warning and the
   * element, its supported paint and everything inside it stay editable. `captureVisualRegion`
   * is still asked for what has no editable form (a complex SVG), and may answer null.
   */
  readonly capturesPixels?: false;
}

export interface VisualRegionSession {
  capture(request: VisualRegionRequest): Promise<string | null>;
  /**
   * Restores the page even after a failed grab. An explicit next viewport is positioned while
   * still isolated and kept after style restoration; absent, the original scroll is restored.
   * Idempotent; no capture may follow disposal.
   */
  dispose(options?: { nextViewport?: { x: number; y: number } }): Promise<void>;
}

export interface VisualRegionRequest {
  /** The snapshot's element table (`globalThis[stateKey][index]` is the region's element). */
  stateKey: string;
  index: number;
  layer: DomLayer;
  /**
   * The layer's box in document CSS px. `layer.rect` is relative to the capture root; this is
   * the one place the root's offset is added back, so hosts never reconstruct it.
   */
  documentRect: { x: number; y: number; width: number; height: number };
  backgroundOnly: boolean;
  extent: { width: number; height: number };
  timeoutMs: number;
}

/** The capture exceeded one of its `CaptureLimits` budgets. */
export class CaptureLimitError extends Error {
  readonly code = 'CaptureLimit' as const;
  constructor(message: string) {
    super(message);
    this.name = 'CaptureLimitError';
  }
}

/** One bounded capture step, or the whole capture, outlived its deadline. */
export class CaptureTimeoutError extends Error {
  readonly code = 'CaptureTimeout' as const;
  constructor(message: string) {
    super(message);
    this.name = 'CaptureTimeoutError';
  }
}

/** The host failed in a way the capture cannot recover from (the page could not be driven). */
export class CaptureFailedError extends Error {
  readonly code = 'CaptureFailed' as const;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CaptureFailedError';
  }
}

/**
 * A scroll control clicked to learn where it leads changed the page outside its component; a
 * capture with `probeControls: false` of a fresh load clicks nothing and is not refused this way.
 */
export class CaptureControlChangedPageError extends CaptureFailedError {
  constructor() {
    super(
      'capture failed: a scroll control changed content outside its component',
    );
    this.name = 'CaptureControlChangedPageError';
  }
}

/** An element capture's `root.selector` matches no element on the loaded page. */
export class CaptureRootNotFoundError extends Error {
  readonly code = 'CaptureRootNotFound' as const;
  constructor(message: string) {
    super(message);
    this.name = 'CaptureRootNotFoundError';
  }
}
