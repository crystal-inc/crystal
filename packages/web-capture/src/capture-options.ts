import type { CaptureWarning, WebImportLayerTree } from '@repo/api-contracts';
import type { CaptureLimits } from './capture-limits';

export interface CapturePageOptions {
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
  /**
   * Capture one element instead of the page: found by the picker's structural path, and — when
   * `tag` is given — refused unless it is still an element of the tag the picker reported.
   */
  root?: { path: string; tag?: string };
  /** Cancels the capture; it rejects with `signal.reason`. */
  signal?: AbortSignal;
  /** Diagnostics for recovered failures (a visual fallback that failed, an unexpected error). */
  log?: (event: string, details: Record<string, unknown>) => void;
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
