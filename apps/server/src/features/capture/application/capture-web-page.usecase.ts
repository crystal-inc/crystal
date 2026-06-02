import type { Logger } from 'pino'
import type { CaptureResult } from '@repo/api-contracts'
import type { BrowserCapturePort } from '../domain/ports/browser-capture.port'
import type { CaptureRequest } from '../domain/capture.types'
import { assertSafeUrl } from '../domain/url-policy'

export interface CaptureWebPageDeps {
  browserCapture: BrowserCapturePort
  logger: Logger
}

export type CaptureWebPageUseCase = (req: CaptureRequest) => Promise<CaptureResult>

export function createCaptureWebPageUseCase(deps: CaptureWebPageDeps): CaptureWebPageUseCase {
  return async (req) => {
    // Structural SSRF gate before the adapter connects (the adapter re-checks DNS + per-request). A
    // rejection here is a security signal — a request aimed capture at a private/internal address —
    // so log a warn before rethrowing.
    try {
      assertSafeUrl(req.url)
    } catch (err) {
      deps.logger.warn({ url: req.url, err }, 'capture rejected: unsafe URL (SSRF gate)')
      throw err
    }

    const result = await deps.browserCapture.capture(req)

    // One structured line per successful capture — the operational signal at `info`: latency, output
    // size, and fidelity at a glance. Log warning CODES + counts, never the full warning/layer
    // payloads (verbose, and the page is user content — bodies never hit the logs).
    const { metrics, warnings } = result
    deps.logger.info(
      {
        url: req.url,
        viewportWidth: metrics.viewportWidth,
        captureMs: metrics.captureMs,
        nodeCount: metrics.nodeCount,
        requestCount: metrics.requestCount,
        blockedRequestCount: metrics.blockedRequestCount,
        warningCount: warnings.length,
        warningCodes: warnings.length ? [...new Set(warnings.map((w) => w.code))] : undefined,
      },
      'capture complete',
    )

    return result
  }
}
