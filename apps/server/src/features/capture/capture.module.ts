import { asFunction, type AwilixContainer } from 'awilix'
import Browserbase from '@browserbasehq/sdk'
import { chromium, type Browser } from 'playwright'
import type { Logger } from 'pino'
import type { SecretsProvider } from '../../shared/secrets/secrets.port'
import type { LoggerRegistry } from '../../shared/observability/loggerRegistry'
import { createPlaywrightCaptureAdapter } from './adapters/outbound/playwright-capture.adapter'
import { createCaptureWebPageUseCase } from './application/capture-web-page.usecase'

/**
 * Build the prod `connect` wrapper the Playwright adapter depends on: create a remote browser
 * session, connect Playwright over CDP, and ALWAYS request the session be released when the
 * browser disconnects (the adapter only closes the browser it is handed, so the remote session
 * lifecycle is our responsibility here). Session-release failures are logged via the injected
 * (request-scoped) logger.
 *
 * Credentials are resolved through the `SecretsProvider` seam — NOT read from `config` directly —
 * so swapping the secret SOURCE to a manager (Vault / AWS-SM) is a single adapter registration in
 * `main/compose.ts`; this wrapper does not change. Verified by types + the module test; a live
 * round-trip needs real Browserbase credentials.
 */
export function createBrowserbaseConnect(
  secrets: SecretsProvider,
  logger: Logger,
): () => Promise<Browser> {
  const apiKey = secrets.require('BROWSERBASE_API_KEY')
  const projectId = secrets.require('BROWSERBASE_PROJECT_ID')
  return async () => {
    const bb = new Browserbase({ apiKey })
    const session = await bb.sessions.create({ projectId })
    const browser = await chromium.connectOverCDP(session.connectUrl)
    browser.on('disconnected', () => {
      void bb.sessions
        .update(session.id, { status: 'REQUEST_RELEASE', projectId })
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
 * - `browserCapture`: the Playwright adapter driven by a Browserbase connect wrapper whose
 *   credentials come from the `secretsProvider` seam.
 * - `captureWebPageUseCase`: the application use-case (closes over `browserCapture`).
 *
 * Both are registered as SCOPED so they are built per request and receive the request-scoped
 * `logger` (the pino child carrying `reqId`); cleanup/session-release failures therefore log with
 * request context. Resolution still goes through the request scope, which inherits the container.
 */
export function registerCaptureModule(container: AwilixContainer): void {
  container.register({
    browserCapture: asFunction(
      ({
        secretsProvider,
        logger,
        loggerRegistry,
      }: {
        secretsProvider: SecretsProvider
        logger: Logger
        loggerRegistry: LoggerRegistry
      }) => {
        // Tag this feature's lines with `module: 'capture'` (+ the request's `reqId`) at the
        // capture module's level — see LoggerRegistry.
        const log = loggerRegistry.child(logger, 'capture')
        return createPlaywrightCaptureAdapter({
          connect: createBrowserbaseConnect(secretsProvider, log),
          logger: log,
        })
      },
    ).scoped(),
    captureWebPageUseCase: asFunction(({ browserCapture }) =>
      createCaptureWebPageUseCase({ browserCapture }),
    ).scoped(),
  })
}
