/** Hard caps that bound the cost and blast radius of a single capture. */
export interface CaptureLimits {
  /**
   * Wall-clock deadline for the WHOLE capture — launch, navigation, extraction and asset inlining.
   * When it passes, the browser and its egress proxy are torn down, whatever step is running.
   */
  maxCaptureMs: number;
  /** Max wall-clock for any single in-page evaluation (extractor passes, one asset fetch). */
  maxEvaluateMs: number;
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
   * URL of a redirect chain) and by the egress proxy, which counts every request and tunnel —
   * including redirect hops, WebSockets and service-worker traffic the route never sees.
   */
  maxNetworkRequests: number;
  /** Max bytes relayed through the egress proxy, both directions, for one capture. */
  maxNetworkBytes: number;
  /** Max bytes for a single inlined resource (a fetched image, or the payload of a `data:` URL). */
  maxSingleResourceBytes: number;
  /** Max total size of every inlined asset's data URL together; later assets are dropped. */
  maxTotalAssetBytes: number;
}

export const DEFAULT_CAPTURE_LIMITS: CaptureLimits = {
  maxCaptureMs: 30_000,
  maxEvaluateMs: 10_000,
  maxPageHeight: 20_000,
  maxLayerNodes: 20_000,
  maxLayerDepth: 128,
  maxSnapshotBytes: 50_000_000,
  maxNetworkRequests: 500,
  maxNetworkBytes: 100_000_000,
  maxSingleResourceBytes: 5_000_000,
  maxTotalAssetBytes: 25_000_000,
};
