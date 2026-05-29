import type { CaptureResult } from '@repo/api-contracts'
import type { BrowserCapturePort } from '../domain/ports/browser-capture.port'
import type { CaptureRequest } from '../domain/capture.types'
import { assertSafeUrl } from '../domain/url-policy'

export interface CaptureWebPageDeps {
  browserCapture: BrowserCapturePort
}

export type CaptureWebPageUseCase = (req: CaptureRequest) => Promise<CaptureResult>

export function createCaptureWebPageUseCase(deps: CaptureWebPageDeps): CaptureWebPageUseCase {
  return async (req) => {
    assertSafeUrl(req.url) // structural SSRF gate before the adapter connects (adapter re-checks DNS + per-request)
    return deps.browserCapture.capture(req)
  }
}
