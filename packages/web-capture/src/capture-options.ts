import type { CaptureWarning, WebImportLayerTree } from '@repo/api-contracts';
import type { CaptureLimits } from './capture-limits';

/**
 * One element to capture: found by the picker's structural path, and — when `tag` is given —
 * refused unless it is still an element of the tag the picker reported; or the first element a
 * CSS `selector` matches in `<body>`.
 */
export type CaptureRoot =
  | { path: string; tag?: string }
  | { selector: string };

export interface PreparePageCaptureOptions {
  /**
   * The driven page's viewport. The host has already loaded the page at `width × height`;
   * `fullHeight` captures the whole document instead of the first screen.
   */
  viewport: {
    width: number;
    height: number;
    pixelRatio: number;
    fullHeight: boolean;
  };
  /** Overrides on `DEFAULT_CAPTURE_LIMITS`. */
  limits?: Partial<CaptureLimits>;
  /** Cancels the preparation (or, for `capturePage`, the capture); it rejects with `signal.reason`. */
  signal?: AbortSignal;
  /** Diagnostics for recovered failures (a visual fallback that failed, an unexpected error). */
  log?: (event: string, details: Record<string, unknown>) => void;
  /**
   * Click scroll components' controls (dots, tabs, next/previous) to learn where each leads.
   * `false` leaves the page untouched: scrollers are still captured by scrolling, without
   * controls. Defaults to `true`.
   */
  probeControls?: boolean;
}

export interface CapturePageOptions extends PreparePageCaptureOptions {
  /** Capture one element instead of the page. */
  root?: CaptureRoot;
}

/** A loaded page prepared once, from which element roots are captured (`preparePageCapture`). */
export interface PreparedPageCapture {
  /** What preparation itself warned about; every capture's `warnings` starts with these. */
  readonly warnings: readonly CaptureWarning[];
  /**
   * Capture one element of the prepared page — what `capturePage` with this `root` would answer
   * on the same loaded page. Repeatable; calls run one at a time, in call order, each under its
   * own `maxCaptureMs` deadline that `options.signal` can also end. A root its deadline or signal
   * ends is answered at once, but the next root starts only after it has released the page; a
   * root cancelled while it waits its turn rejects at once and never touches the page.
   */
  captureRoot(
    root: CaptureRoot,
    options?: { signal?: AbortSignal },
  ): Promise<CaptureResult>;
}

export interface CaptureMetrics {
  layerNodes: number;
  assets: number;
  fonts: number;
  /** The captured height in CSS px: the page (after truncation) or the element. */
  pageHeight: number;
  elapsedMs: number;
}

export interface CaptureResult {
  layerTree: WebImportLayerTree;
  warnings: CaptureWarning[];
  metrics: CaptureMetrics;
}
