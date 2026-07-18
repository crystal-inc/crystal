import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import type { Browser, BrowserContext, Page, Route } from 'playwright'
import type { Logger } from 'pino'
import type { CaptureMetrics, CaptureResult, CaptureWarning, WebImportAsset } from '@repo/api-contracts'
import { AppError } from '../../../../shared/errors/base-error'
import type { BrowserCapturePort } from '../../domain/ports/browser-capture.port'
import type { CaptureRequest } from '../../domain/capture.types'
import { CaptureFailedError, CaptureLimitExceededError } from '../../domain/capture.errors'
import { assertSafeUrl } from '../../domain/url-policy'
import { isPrivateIp } from '../../../../shared/security/networkAddress'
import { resolveAndAssertPublicHost } from '../../domain/resolve-public-host'
import { normalizeLayerTree, type CapturedPaintRank } from './normalize'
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
 *
 * TODO(capture-svg-truncation): the vendor extractor can hand us a
 * TRUNCATED `fill.url` for an inline-SVG background-image — e.g. linear.app's hero bg arrived as
 * `data:image/svg+xml,<svg ...><g filter='url(#a` cut to ~138 chars mid-tag. A `data:` URL passes
 * straight through `collectAssets` untouched, so the cut only surfaces far downstream where the
 * web-import SVG decoder rejects the malformed markup ("Could not parse SVG markup") and skips the
 * node. Fix direction: re-extract the background-image data URL ourselves in-page (bypassing the
 * vendor's `fill.url`), or at minimum detect an incomplete `data:` URL here and warn precisely.
 * (Possibly the same gap behind the recurring "image asset missing" warnings.)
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

        // 7c. Paint-order pass. The extractor emits DOM order, which is NOT the CSS paint order
        // (z-index, stacking contexts, position, blend modes all reorder it). Read the browser's
        // REAL front-to-back order via `elementsFromPoint` — temporarily forcing pointer-events:auto
        // so decorative `pointer-events: none` layers (gradients) are visible to hit-testing — sample
        // each element (centre + corners), turn the per-point front-to-back stacks into "A behind B"
        // edges, and topo-sort them (DOM order as the tiebreak) into a global paint rank per element.
        // normalize matches each node by rect and orders siblings by it, so a background paints behind
        // content. pointer-events affects only hit-testing, never layout or paint order — so forcing
        // it does not perturb what we measure, and the injected stylesheet is removed immediately.
        //
        // Fail-safe: a paint-order failure must NEVER fail the whole import. On any error we log and
        // fall back to an empty list, which makes normalize keep the extractor's DOM order.
        let paintRanks: CapturedPaintRank[] = []
        try {
          paintRanks = await page.evaluate(() => {
            // tsx/esbuild (keepNames) wraps named inner functions with a module-level `__name`
            // helper. Only this function's BODY is serialized into the page — the helper isn't —
            // so the instrumented `__name(fn, 'name')` calls would throw `__name is not defined`.
            // Define a no-op shim on the global first; the bare `__name` references resolve to it.
            const G = globalThis as unknown as { __name?: (f: unknown) => unknown }
            if (typeof G.__name !== 'function') G.__name = (f) => f
            const style = document.createElement('style')
            style.textContent = '*{pointer-events:auto !important;}'
            document.head.appendChild(style)
            try {
              const W = window.innerWidth
              const H = window.innerHeight
              const els: Element[] = []
              const rects: DOMRect[] = []
              const idOf = new Map<Element, number>()
              for (const el of Array.from(document.querySelectorAll('*'))) {
                const r = el.getBoundingClientRect()
                if (r.width <= 0 || r.height <= 0) continue
                idOf.set(el, els.length)
                els.push(el)
                rects.push(r)
              }
              const n = els.length
              const adj: Set<number>[] = Array.from({ length: n }, () => new Set<number>())
              const addEdge = (back: number, front: number): void => {
                if (back !== front) adj[back]!.add(front)
              }
              const sampleAt = (x: number, y: number): void => {
                if (x < 0 || y < 0 || x >= W || y >= H) return
                const stack = document.elementsFromPoint(x, y) // front-to-back
                let prev = -1
                for (let i = stack.length - 1; i >= 0; i--) {
                  // iterate back-to-front: each captured element is in front of the previous one
                  const id = idOf.get(stack[i]!)
                  if (id === undefined) continue
                  if (prev !== -1) addEdge(prev, id)
                  prev = id
                }
              }
              for (let i = 0; i < n; i++) {
                const r = rects[i]!
                sampleAt(r.left + r.width / 2, r.top + r.height / 2)
                sampleAt(r.left + 2, r.top + 2)
                sampleAt(r.right - 2, r.top + 2)
                sampleAt(r.left + 2, r.bottom - 2)
                sampleAt(r.right - 2, r.bottom - 2)
              }
              // Cycle-tolerant topological order via iterative DFS, ranking by finish order. An edge
              // back→front means "back is painted before front", and a node finishes only AFTER every
              // front-neighbour it points to — so assigning ranks in REVERSE finish order yields the
              // paint order (back to front). Unlike Kahn's (which strands cyclic nodes, forcing a
              // dump-at-one-end), DFS keeps a CYCLIC background BEHIND the content it points in front of:
              // its many forward edges push its finish late → a low rank → painted first. (Stripe's hero
              // blends a canvas with a hard-light heading, so its layers form a genuine cycle in the
              // sampled order — and the gradient must still land behind the header/text.) Iterative to
              // avoid deep-recursion overflow; start nodes + children visited in id order so unconstrained
              // elements keep their natural document order.
              const rank = new Int32Array(n)
              const state = new Uint8Array(n) // 0 = unvisited, 1 = on stack, 2 = finished
              const dfsStack: number[] = []
              let remaining = n
              for (let start = 0; start < n; start++) {
                if (state[start] !== 0) continue
                dfsStack.push(start)
                while (dfsStack.length) {
                  const u = dfsStack[dfsStack.length - 1]!
                  if (state[u] === 0) {
                    state[u] = 1
                    // push children in descending id so the smallest is popped (visited) first
                    const children = [...adj[u]!].sort((a, b) => b - a)
                    for (const v of children) if (state[v] === 0) dfsStack.push(v)
                  } else {
                    dfsStack.pop()
                    if (state[u] === 1) {
                      state[u] = 2
                      rank[u] = --remaining // late finishers (back-most) get the lowest ranks
                    }
                  }
                }
              }
              const out: { x: number; y: number; width: number; height: number; rank: number }[] = new Array(n)
              for (let i = 0; i < n; i++) {
                const rr = rects[i]!
                out[i] = {
                  x: Math.round(rr.left),
                  y: Math.round(rr.top),
                  width: Math.round(rr.width),
                  height: Math.round(rr.height),
                  rank: rank[i]!,
                }
              }
              return out
            } finally {
              style.remove()
            }
          })
        } catch (err) {
          deps.logger?.warn({ err }, 'capture: paint-order pass failed; falling back to DOM order')
        }

        // 8. Inline images → assets.
        const assets = await collectAssets(page, flat, limits)

        // 9. Normalize + merge capture-level warnings.
        const { layerTree, warnings: normalizeWarnings } = normalizeLayerTree(flat, assets, textStyles, paintRanks)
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
