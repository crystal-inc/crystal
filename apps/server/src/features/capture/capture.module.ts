import { asFunction, type AwilixContainer } from 'awilix'
import { chromium, type Browser } from 'playwright'
import type { Logger } from 'pino'
import type { LoggerRegistry } from '../../shared/observability/loggerRegistry'
import type { BrowserCapturePort } from './domain/ports/browser-capture.port'
import { createPlaywrightCaptureAdapter } from './adapters/outbound/playwright-capture.adapter'
import { createCaptureWebPageUseCase } from './application/capture-web-page.usecase'

/**
 * Build the `connect` wrapper the Playwright adapter depends on: launch a LOCAL headless Chromium.
 *
 * The adapter closes the browser it is handed, so each capture gets a fresh process that dies right
 * after — one page per launch, no leak accumulation. `--disable-dev-shm-usage` routes Chromium's
 * shared memory to `/tmp` so it doesn't crash on a container's small `/dev/shm`; the sandbox stays
 * ON (we render arbitrary user-supplied URLs), so a container MUST run non-root — the official
 * Playwright Docker image does. Chromium must be installed (`playwright install chromium`, or the
 * Playwright base image).
 *
 * No managed/remote browser, no credentials — capturing is free, self-hosted infra. The `connect`
 * port stays the swap point if a managed/stealth source is ever wanted again.
 */
export function createLocalChromiumConnect(): () => Promise<Browser> {
  return () => chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] })
}

/**
 * Wire the capture feature's ports -> adapters into the root container.
 *
 * - `browserCapture`: the Playwright adapter driven by a local-Chromium connect wrapper.
 * - `captureWebPageUseCase`: the application use-case (closes over `browserCapture`).
 *
 * Both are registered as SCOPED so they are built per request and receive the request-scoped
 * `logger` (the pino child carrying `reqId`); cleanup failures therefore log with request context.
 */
export function registerCaptureModule(container: AwilixContainer): void {
  container.register({
    // One per-request 'capture' module child (tags lines with `module: 'capture'` + the request's
    // `reqId` at the capture module's level — see LoggerRegistry), shared by the adapter AND the
    // use-case so both log under the same module.
    captureLogger: asFunction(
      ({ logger, loggerRegistry }: { logger: Logger; loggerRegistry: LoggerRegistry }) =>
        loggerRegistry.child(logger, 'capture'),
    ).scoped(),
    browserCapture: asFunction(({ captureLogger }: { captureLogger: Logger }) =>
      createPlaywrightCaptureAdapter({
        connect: createLocalChromiumConnect(),
        logger: captureLogger,
      }),
    ).scoped(),
    captureWebPageUseCase: asFunction(
      ({ browserCapture, captureLogger }: { browserCapture: BrowserCapturePort; captureLogger: Logger }) =>
        createCaptureWebPageUseCase({ browserCapture, logger: captureLogger }),
    ).scoped(),
  })
}
