import type { CaptureLimits } from './capture-limits';
import type { DomLayer, DomSnapshot, DomSnapshotOptions } from './dom-snapshot';

/**
 * Everything the layer-tree builder needs from a browser driver. Playwright (server) and a
 * WKWebView bridge (native) each implement it; `extractPageLayers` stays host-agnostic.
 */
export interface CaptureHost {
  /** A fresh `globalThis` slot name for this capture's in-page state. */
  newStateKey(): string;
  snapshot(options: DomSnapshotOptions): Promise<DomSnapshot>;
  release(stateKey: string): Promise<void>;
  /** Response bytes the browser already loaded (e.g. cross-origin images), as a data URL. */
  readLoadedAsset?(url: string): Promise<string | null>;
  fetchAsset(url: string, limits: CaptureLimits): Promise<string | null>;
  captureVisualRegion(request: VisualRegionRequest): Promise<string | null>;
  /**
   * When an image cannot be read or fetched, crop its pixels from the visible
   * viewport through `captureVisualRegion` instead of leaving it empty. Only a
   * host whose region capture is a cheap snapshot of the live page sets it.
   */
  readonly cropFailedImages?: boolean;
  rasterizeSvgFill(
    dataUrl: string,
    edge: number,
    timeoutMs: number,
  ): Promise<string | null>;
  /** Pixel dimensions of a raster data URL, or null when it cannot be read within `maxPixels`. */
  imageSize(
    dataUrl: string,
    maxPixels: number,
  ): Promise<{ width: number; height: number } | null>;
}

export interface VisualRegionRequest {
  stateKey: string;
  index: number;
  layer: DomLayer;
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

/** One bounded capture step outlived its deadline. */
export class CaptureTimeoutError extends Error {
  readonly code = 'CaptureTimeout' as const;
  constructor(message: string) {
    super(message);
    this.name = 'CaptureTimeoutError';
  }
}
