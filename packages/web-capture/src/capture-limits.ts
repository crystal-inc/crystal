import type { LoadedAssetKind } from './capture-host';

/** Hard caps that bound the cost and blast radius of a single capture. */
export interface CaptureLimits {
  /**
   * Wall-clock deadline for measuring the page and collecting its resources. Hosted capture
   * also spends this allowance on browser startup and navigation. The device opens its WebView
   * under a separate navigation deadline before running the shared capture.
   */
  maxCaptureMs: number;
  /** Max wall-clock for a bounded browser call such as one asset fetch or snapshot chunk read. */
  maxEvaluateMs: number;
  /** Max wall-clock for collecting all exact source fonts within the capture deadline. */
  maxSourceFontCaptureMs: number;
  /** Max page height in CSS px before truncation (PAGE_TRUNCATED). */
  maxPageHeight: number;
  /** Max number of extracted layer nodes before we bail (CaptureLimitExceededError). */
  maxLayerNodes: number;
  /** Maximum editable ancestry depth before capturing the deeper region as pixels. */
  maxLayerDepth: number;
  /** Snapshot budget: serialized DOM measurements and decoded RGBA bytes of one capture viewport. */
  maxSnapshotBytes: number;
  /**
   * Max requests the browser may make. Enforced twice: by the page route (which sees only the first
   * URL of a redirect chain) and by the egress proxy, which counts every request and tunnel,
   * including redirect hops, WebSockets and service-worker traffic the route never sees.
   */
  maxNetworkRequests: number;
  /** Max bytes relayed through the egress proxy, both directions, for one capture. */
  maxNetworkBytes: number;
  /** Max bytes of one stylesheet or font, including a decoded or instanced font. */
  maxSingleResourceBytes: number;
  /** Max bytes of one fetched or rasterized image, before encoding it in the capture. */
  maxImageBytes: number;
  /** Max binary bytes retained by each source buffer or font normalization cache. */
  maxRetainedResourceBytes: number;
  /** Max image data URL characters, leaving room in the result for exact fonts. */
  maxImageAssetCharacters: number;
  /** Max combined image and font data URL characters in one capture result. */
  maxTotalAssetCharacters: number;
}

/** Image admission also honors a smaller total requested by a caller. */
export function imageAssetCharacterLimit(limits: CaptureLimits): number {
  return Math.min(
    limits.maxImageAssetCharacters,
    limits.maxTotalAssetCharacters,
  );
}

export function capturedResourceByteLimit(
  limits: CaptureLimits,
  kind: LoadedAssetKind,
): number {
  return kind === 'Image'
    ? limits.maxImageBytes
    : limits.maxSingleResourceBytes;
}

export const DEFAULT_CAPTURE_LIMITS: CaptureLimits = {
  maxCaptureMs: 45_000,
  maxEvaluateMs: 10_000,
  maxSourceFontCaptureMs: 20_000,
  maxPageHeight: 60_000,
  maxLayerNodes: 20_000,
  maxLayerDepth: 128,
  maxSnapshotBytes: 50_000_000,
  maxNetworkRequests: 1_000,
  maxNetworkBytes: 100_000_000,
  maxSingleResourceBytes: 5_000_000,
  maxImageBytes: 12_000_000,
  maxRetainedResourceBytes: 25_000_000,
  maxImageAssetCharacters: 40_000_000,
  maxTotalAssetCharacters: 60_000_000,
};
