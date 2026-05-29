import type { CaptureResult } from '@repo/api-contracts'
import type { CaptureRequest } from '../capture.types'

/** Renders a (already-validated) URL and returns a normalized layer tree + capture diagnostics. */
export interface BrowserCapturePort {
  capture(request: CaptureRequest): Promise<CaptureResult>
}
