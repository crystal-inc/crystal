/** Hard caps that bound the cost and blast radius of a single capture. */
export interface CaptureLimits {
  /** Max wall-clock for the navigation (passed to `page.goto` timeout). */
  maxCaptureMs: number
  /** Max page height in CSS px before truncation (PAGE_TRUNCATED). */
  maxPageHeight: number
  /** Max number of extracted layer nodes before we bail (CaptureLimitExceededError). */
  maxLayerNodes: number
  /** Max in-flight network requests before further requests are aborted. */
  maxNetworkRequests: number
  /** Max bytes for a single inlined resource (e.g. an image); larger is skipped. */
  maxSingleResourceBytes: number
}

export const DEFAULT_CAPTURE_LIMITS: CaptureLimits = {
  maxCaptureMs: 30_000,
  maxPageHeight: 20_000,
  maxLayerNodes: 20_000,
  maxNetworkRequests: 500,
  maxSingleResourceBytes: 5_000_000,
}
