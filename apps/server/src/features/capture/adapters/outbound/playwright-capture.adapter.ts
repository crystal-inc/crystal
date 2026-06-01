import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import type { Browser, BrowserContext, Page, Route } from 'playwright'
import type { Logger } from 'pino'
import type { CaptureMetrics, CaptureResult, CaptureWarning, WebImportAsset } from '@repo/api-contracts'
import { AppError } from '../../../../shared/errors/base-error'
import type { BrowserCapturePort } from '../../domain/ports/browser-capture.port'
import type { CaptureRequest } from '../../domain/capture.types'
import { CaptureFailedError, CaptureLimitExceededError } from '../../domain/capture.errors'
import { assertSafeUrl, isPrivateIp } from '../../domain/url-policy'
import { resolveAndAssertPublicHost } from '../../domain/resolve-public-host'
import { normalizeLayerTree } from './normalize'
import { type CaptureLimits, DEFAULT_CAPTURE_LIMITS } from './capture-limits'

const require = createRequire(import.meta.url)

/** The third-party browser bundle. Resolved at module load so a packaging error surfaces eagerly. */
const EXTRACTOR_BROWSER_BUNDLE_PATH = require.resolve('@builder.io/html-to-figma/browser')

const FIXED_VIEWPORT_HEIGHT = 900

export interface PlaywrightCaptureDeps {
  /** Yields a connected browser. Prod: a remote session; test: a local chromium launch. */
  connect: () => Promise<Browser>
  limits?: Partial<CaptureLimits>
  /** Request-scoped logger; cleanup failures are logged here (best-effort, no-op if absent). */
  logger?: Logger
  /** ONLY the test sets this — relaxes URL/host SSRF checks so `file://` fixtures can be loaded. */
  allowLocalFileForTest?: boolean
}

// --- pure helpers (unit-testable; no IO) ---------------------------------------------------

/**
 * Synchronous per-request allow decision used by the route interceptor. Allows only http/https
 * and rejects literal-private hosts. DNS-based rebinding is handled out of band (the navigation
 * host is resolved up front); per-request we keep this synchronous and cheap, and because each
 * redirect hop is a fresh request it is re-applied on every hop.
 */
export function isRequestAllowed(reqUrl: string, allowLocalFileForTest = false): boolean {
  let parsed: URL
  try {
    parsed = new URL(reqUrl)
  } catch {
    return false
  }
  if (allowLocalFileForTest) return true
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  return !isPrivateIp(parsed.hostname)
}

/** Raw library node shape we read from locally — only the bits we need to find image fills. */
interface RawImageishNode {
  fills?: Array<{ type?: string; url?: string } | undefined> | undefined
}

/**
 * Collect the unique IMAGE-fill URLs present in the flat extractor output. Deterministic order
 * (first-seen) so downstream asset arrays are stable.
 */
export function collectImageUrls(flat: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const urls: string[] = []
  for (const node of flat) {
    const fills = (node as RawImageishNode)?.fills
    if (!Array.isArray(fills)) continue
    for (const fill of fills) {
      if (fill?.type === 'IMAGE' && typeof fill.url === 'string' && fill.url.length > 0) {
        if (!seen.has(fill.url)) {
          seen.add(fill.url)
          urls.push(fill.url)
        }
      }
    }
  }
  return urls
}

// --- in-page extractor surface --------------------------------------------------------------

// The injected UMD bundle sets a GLOBAL object `window.htmlToFigma` whose `.htmlToFigma` is the
// callable. We declare just enough to call it inside `page.evaluate` without `any`.
declare global {
  interface Window {
    htmlToFigma?: { htmlToFigma?: (root: HTMLElement) => unknown[] }
  }
}

// --- adapter --------------------------------------------------------------------------------

export function createPlaywrightCaptureAdapter(deps: PlaywrightCaptureDeps): BrowserCapturePort {
  const limits: CaptureLimits = { ...DEFAULT_CAPTURE_LIMITS, ...deps.limits }
  const allowLocalFileForTest = deps.allowLocalFileForTest ?? false

  return {
    async capture(request: CaptureRequest): Promise<CaptureResult> {
      const startedAt = Date.now()

      // 1. Defense-in-depth URL check (structural + DNS) unless we're loading a local fixture.
      if (!allowLocalFileForTest) {
        assertSafeUrl(request.url)
        await resolveAndAssertPublicHost(new URL(request.url).hostname)
      }

      // 2. Connect. If this throws, there is no browser to clean up.
      const browser = await deps.connect()

      let context: BrowserContext | undefined
      let requestCount = 0
      let blockedRequestCount = 0

      try {
        context = await browser.newContext({
          viewport: { width: request.viewport.width, height: FIXED_VIEWPORT_HEIGHT },
          // We inject our OWN analysis bundle (`addScriptTag`) to extract the layer tree. A strict
          // site CSP (`script-src` without `'unsafe-inline'` — stripe, github, many SaaS/banks)
          // would otherwise block that injection and fail the whole capture. Disabling CSP
          // enforcement only affects this throwaway capture context, never the user's browser.
          bypassCSP: true,
        })

        // 3. Request interception: enforce protocol + private-host blocking + request budget.
        await context.route('**/*', (route: Route) => {
          const reqUrl = route.request().url()
          requestCount += 1
          if (requestCount > limits.maxNetworkRequests) {
            blockedRequestCount += 1
            void route.abort()
            return
          }
          if (!isRequestAllowed(reqUrl, allowLocalFileForTest)) {
            blockedRequestCount += 1
            void route.abort()
            return
          }
          void route.continue()
        })

        const page = await context.newPage()

        // 4. Navigate.
        const response = await page.goto(request.url, {
          waitUntil: 'networkidle',
          timeout: limits.maxCaptureMs,
        })
        // `file://` navigations have no HTTP response; only gate on real responses.
        if (response && response.status() >= 400) {
          throw new CaptureFailedError(`capture failed: navigation returned HTTP ${response.status()}`)
        }

        const captureWarnings: CaptureWarning[] = []

        // 5. Full height + truncation.
        let pageHeight = FIXED_VIEWPORT_HEIGHT
        if (request.viewport.fullHeight) {
          const scrollHeight = await page.evaluate(() => document.body.scrollHeight)
          const measured = typeof scrollHeight === 'number' && Number.isFinite(scrollHeight) ? scrollHeight : 0
          pageHeight = Math.max(FIXED_VIEWPORT_HEIGHT, measured)
          if (pageHeight > limits.maxPageHeight) {
            captureWarnings.push({
              code: 'PAGE_TRUNCATED',
              severity: 'warning',
              message: `page height ${pageHeight}px exceeds cap ${limits.maxPageHeight}px; truncated`,
            })
            pageHeight = limits.maxPageHeight
          }
          await page.setViewportSize({ width: request.viewport.width, height: pageHeight })
        }

        // 6. Inject extractor bundle, then smoke-assert the callable is present.
        const extractorSource = readFileSync(EXTRACTOR_BROWSER_BUNDLE_PATH, 'utf8')
        await page.addScriptTag({ content: extractorSource })
        const extractorReady = await page.evaluate(
          () => typeof window.htmlToFigma?.htmlToFigma === 'function',
        )
        if (!extractorReady) {
          throw new CaptureFailedError('capture failed: extractor failed to load')
        }

        // 7. Extract the flat node list.
        const flat = await page.evaluate(() => {
          const fn = window.htmlToFigma?.htmlToFigma
          if (!fn) return []
          return fn(document.body)
        })
        if (flat.length > limits.maxLayerNodes) {
          throw new CaptureLimitExceededError(
            `capture failed: ${flat.length} layer nodes exceeds cap ${limits.maxLayerNodes}`,
          )
        }

        // 7b. The extractor drops font WEIGHT + STYLE. Recover them with a computed-style pass
        // over leaf text elements, tagged with their page-space rect so the normalizer can match
        // each captured text node against its source element (smallest enclosing → applies).
        const textStyles = await page.evaluate(() => {
          const out: { x: number; y: number; width: number; height: number; fontWeight: number; italic: boolean }[] = []
          const sx = window.scrollX
          const sy = window.scrollY
          document.body.querySelectorAll('*').forEach((el) => {
            let hasText = false
            for (const child of Array.from(el.childNodes)) {
              if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim()) {
                hasText = true
                break
              }
            }
            if (!hasText) return
            const r = el.getBoundingClientRect()
            if (r.width <= 0 || r.height <= 0) return
            const cs = window.getComputedStyle(el)
            out.push({
              x: r.x + sx,
              y: r.y + sy,
              width: r.width,
              height: r.height,
              fontWeight: parseInt(cs.fontWeight, 10) || 400,
              italic: cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique'),
            })
          })
          return out
        })

        // 8. Inline images → assets.
        const assets = await collectAssets(page, flat, limits)

        // 9. Normalize + merge capture-level warnings.
        const { layerTree, warnings: normalizeWarnings } = normalizeLayerTree(flat, assets, textStyles)
        if (blockedRequestCount > 0) {
          captureWarnings.push({
            code: 'REQUEST_BLOCKED',
            severity: 'info',
            message: `${blockedRequestCount} request(s) blocked (private host, disallowed protocol, or over budget)`,
          })
        }
        const warnings = [...captureWarnings, ...normalizeWarnings]

        // 10. Metrics.
        const metrics: CaptureMetrics = {
          captureMs: Date.now() - startedAt,
          viewportWidth: request.viewport.width,
          pageHeight,
          nodeCount: flat.length,
          requestCount,
          blockedRequestCount,
        }

        // 11. Return.
        return { layerTree, warnings, metrics }
      } catch (err) {
        // Our own domain errors already carry a stable code + status — let them pass through to the
        // inbound boundary unchanged. Anything else is an UNEXPECTED failure of the render/extract
        // (a Playwright navigation/evaluation error, the extractor crashing on a hostile DOM, …):
        // log it WITH its stack (otherwise it surfaces as a silent generic 500) and wrap it in a
        // CaptureFailedError so the client gets a clean CAPTURE_FAILED (502), not INTERNAL_SERVER_ERROR.
        if (err instanceof AppError) throw err
        deps.logger?.error({ err, url: request.url }, 'capture failed: unexpected error during render or extract')
        throw new CaptureFailedError('capture failed: the page could not be rendered')
      } finally {
        // 12. Cleanup: never let a cleanup error mask the original throw.
        if (context) {
          await context.close().catch((err: unknown) => {
            deps.logger?.error({ err }, 'capture cleanup: context.close failed')
          })
        }
        await browser.close().catch((err: unknown) => {
          deps.logger?.error({ err }, 'capture cleanup: browser.close failed')
        })
      }
    },
  }
}

/**
 * Build the asset list for every unique IMAGE-fill URL. `data:` URLs pass through directly; remote
 * URLs are fetched IN-PAGE (so they share the page's origin/credentials/cookies and go through the
 * route interceptor) and converted to a data URL, capped at `maxSingleResourceBytes`. Failures and
 * oversize resources are skipped — the normalizer emits a "missing asset" warning for them.
 */
async function collectAssets(page: Page, flat: unknown[], limits: CaptureLimits): Promise<WebImportAsset[]> {
  const urls = collectImageUrls(flat)
  const assets: WebImportAsset[] = []
  for (const url of urls) {
    if (url.startsWith('data:')) {
      assets.push({ id: url, dataUrl: url })
      continue
    }
    const dataUrl = await fetchAsDataUrlInPage(page, url, limits.maxSingleResourceBytes)
    if (dataUrl) {
      assets.push({ id: url, dataUrl })
    }
  }
  return assets
}

/** Fetch a resource inside the page and return a data URL, or null on failure/oversize. */
async function fetchAsDataUrlInPage(page: Page, url: string, maxBytes: number): Promise<string | null> {
  try {
    return await page.evaluate(
      async ({ resourceUrl, byteCap }) => {
        try {
          const res = await fetch(resourceUrl)
          if (!res.ok) return null
          const blob = await res.blob()
          if (blob.size > byteCap) return null
          return await new Promise<string | null>((resolve) => {
            const reader = new FileReader()
            reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob)
          })
        } catch {
          return null
        }
      },
      { resourceUrl: url, byteCap: maxBytes },
    )
  } catch {
    return null
  }
}
