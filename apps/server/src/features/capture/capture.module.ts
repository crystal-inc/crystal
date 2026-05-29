import { asFunction, asValue, type AwilixContainer } from 'awilix'
import Browserbase from '@browserbasehq/sdk'
import { chromium, type Browser } from 'playwright'
import type { AppConfig } from '../../shared/config/env'
import { createPlaywrightCaptureAdapter } from './adapters/outbound/playwright-capture.adapter'
import { createCaptureWebPageUseCase } from './application/capture-web-page.usecase'

/**
 * Build the prod `connect` wrapper the Playwright adapter depends on: create a remote browser
 * session, connect Playwright over CDP, and ALWAYS request the session be released when the
 * browser disconnects (the adapter only closes the browser it is handed, so the remote session
 * lifecycle is our responsibility here).
 *
 * Verified by types only — a live round-trip needs real Browserbase credentials.
 */
function createBrowserbaseConnect(config: AppConfig): () => Promise<Browser> {
  const { browserbaseApiKey, browserbaseProjectId } = config.capture
  return async () => {
    const bb = new Browserbase({ apiKey: browserbaseApiKey })
    const session = await bb.sessions.create({ projectId: browserbaseProjectId })
    const browser = await chromium.connectOverCDP(session.connectUrl)
    browser.on('disconnected', () => {
      void bb.sessions
        .update(session.id, { status: 'REQUEST_RELEASE', projectId: browserbaseProjectId })
        .catch((err: unknown) => {
          console.error('capture: failed to release remote session', err)
        })
    })
    return browser
  }
}

/**
 * Wire the capture feature's ports -> adapters into the root container.
 *
 * - `browserCapture`: the Playwright adapter driven by a Browserbase connect wrapper from config.
 * - `captureWebPageUseCase`: the application use-case. Registered as a SINGLETON — it is stateless
 *   (it only closes over `browserCapture`), so a request scope buys nothing; the inbound handler
 *   resolves it directly from the root container.
 */
export function registerCaptureModule(container: AwilixContainer): void {
  const config = container.resolve<AppConfig>('config')
  container.register({
    browserCapture: asValue(
      createPlaywrightCaptureAdapter({ connect: createBrowserbaseConnect(config) }),
    ),
    captureWebPageUseCase: asFunction(({ browserCapture }) =>
      createCaptureWebPageUseCase({ browserCapture }),
    ).singleton(),
  })
}
