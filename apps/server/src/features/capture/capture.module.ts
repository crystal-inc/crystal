import { asFunction, type AwilixContainer } from 'awilix'
import Browserbase from '@browserbasehq/sdk'
import { chromium, type Browser } from 'playwright'
import type { Logger } from 'pino'
import type { AppConfig } from '../../shared/config/env'
import { createPlaywrightCaptureAdapter } from './adapters/outbound/playwright-capture.adapter'
import { createCaptureWebPageUseCase } from './application/capture-web-page.usecase'

/**
 * Build the prod `connect` wrapper the Playwright adapter depends on: create a remote browser
 * session, connect Playwright over CDP, and ALWAYS request the session be released when the
 * browser disconnects (the adapter only closes the browser it is handed, so the remote session
 * lifecycle is our responsibility here). Session-release failures are logged via the injected
 * (request-scoped) logger.
 *
 * Verified by types only — a live round-trip needs real Browserbase credentials.
 */
function createBrowserbaseConnect(config: AppConfig, logger: Logger): () => Promise<Browser> {
  const { browserbaseApiKey, browserbaseProjectId } = config.capture
  return async () => {
    const bb = new Browserbase({ apiKey: browserbaseApiKey })
    const session = await bb.sessions.create({ projectId: browserbaseProjectId })
    const browser = await chromium.connectOverCDP(session.connectUrl)
    browser.on('disconnected', () => {
      void bb.sessions
        .update(session.id, { status: 'REQUEST_RELEASE', projectId: browserbaseProjectId })
        .catch((err: unknown) => {
          logger.error({ err }, 'capture: failed to release remote session')
        })
    })
    return browser
  }
}

/**
 * Wire the capture feature's ports -> adapters into the root container.
 *
 * - `browserCapture`: the Playwright adapter driven by a Browserbase connect wrapper from config.
 * - `captureWebPageUseCase`: the application use-case (closes over `browserCapture`).
 *
 * Both are registered as SCOPED so they are built per request and receive the request-scoped
 * `logger` (the pino child carrying `reqId`); cleanup/session-release failures therefore log with
 * request context. Resolution still goes through the request scope, which inherits the container.
 */
export function registerCaptureModule(container: AwilixContainer): void {
  container.register({
    browserCapture: asFunction(({ config, logger }: { config: AppConfig; logger: Logger }) =>
      createPlaywrightCaptureAdapter({ connect: createBrowserbaseConnect(config, logger), logger }),
    ).scoped(),
    captureWebPageUseCase: asFunction(({ browserCapture }) =>
      createCaptureWebPageUseCase({ browserCapture }),
    ).scoped(),
  })
}
