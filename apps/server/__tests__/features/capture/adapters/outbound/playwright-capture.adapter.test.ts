import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { chromium, type Browser } from 'playwright'
import { WebImportLayerTreeSchema } from '@repo/api-contracts'
import {
  createPlaywrightCaptureAdapter,
  collectImageUrls,
  isRequestAllowed,
} from '../../../../../src/features/capture/adapters/outbound/playwright-capture.adapter'

const here = dirname(fileURLToPath(import.meta.url))
const fixtureUrl = pathToFileURL(join(here, 'fixtures', 'simple-page.html')).href

// --- pure helpers (always run; no browser needed) ------------------------------------------

describe('isRequestAllowed', () => {
  it('allows http/https public hosts', () => {
    expect(isRequestAllowed('https://example.com/a.png')).toBe(true)
    expect(isRequestAllowed('http://example.com')).toBe(true)
  })

  it('blocks private and loopback hosts', () => {
    expect(isRequestAllowed('http://127.0.0.1/x')).toBe(false)
    expect(isRequestAllowed('http://10.0.0.5/x')).toBe(false)
    expect(isRequestAllowed('http://169.254.169.254/latest/meta-data')).toBe(false)
    expect(isRequestAllowed('http://localhost:3000')).toBe(false)
  })

  it('blocks non-http(s) protocols', () => {
    expect(isRequestAllowed('file:///etc/passwd')).toBe(false)
    expect(isRequestAllowed('ftp://example.com')).toBe(false)
    expect(isRequestAllowed('data:text/plain,hi')).toBe(false)
  })

  it('returns false for unparseable urls', () => {
    expect(isRequestAllowed('not a url')).toBe(false)
  })

  it('allows everything when the local-file test flag is set', () => {
    expect(isRequestAllowed('file:///tmp/x.html', true)).toBe(true)
    expect(isRequestAllowed('http://127.0.0.1', true)).toBe(true)
  })
})

describe('collectImageUrls', () => {
  it('collects unique IMAGE-fill urls in first-seen order', () => {
    const flat = [
      { type: 'FRAME' },
      { type: 'RECTANGLE', fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] },
      { type: 'RECTANGLE', fills: [{ type: 'IMAGE', url: 'a' }] },
      { type: 'RECTANGLE', fills: [{ type: 'IMAGE', url: 'b' }] },
      { type: 'RECTANGLE', fills: [{ type: 'IMAGE', url: 'a' }] }, // dup
    ]
    expect(collectImageUrls(flat)).toEqual(['a', 'b'])
  })

  it('ignores nodes without fills and fills without urls', () => {
    const flat = [{ type: 'TEXT' }, { fills: [{ type: 'IMAGE' }] }, null, { fills: 'nope' }]
    expect(collectImageUrls(flat as unknown[])).toEqual([])
  })
})

// --- happy-path integration (local chromium; skips if the browser binary is absent) --------

// Resolve whether a chromium binary is installed; if not, skip the integration test rather than
// failing CI on a machine without browsers.
function chromiumAvailable(): boolean {
  try {
    const exe = chromium.executablePath()
    return typeof exe === 'string' && exe.length > 0 && existsSync(exe)
  } catch {
    return false
  }
}

const describeIntegration = chromiumAvailable() ? describe : describe.skip

describeIntegration('createPlaywrightCaptureAdapter (local chromium)', () => {
  let browser: Browser | undefined

  afterAll(async () => {
    await browser?.close().catch(() => {})
  })

  it(
    'captures a local fixture into a CaptureResult that validates against the contract',
    async () => {
      const adapter = createPlaywrightCaptureAdapter({
        connect: async () => {
          browser = await chromium.launch()
          return browser
        },
        allowLocalFileForTest: true,
      })

      const result = await adapter.capture({ url: fixtureUrl, viewport: { width: 1440, fullHeight: true } })

      // Strongest correctness check: the layer tree validates against the shared contract schema.
      expect(() => WebImportLayerTreeSchema.parse(result.layerTree)).not.toThrow()
      expect(result.metrics.nodeCount).toBeGreaterThan(0)
      expect(result.metrics.viewportWidth).toBe(1440)
      // The inline data: image should have been carried through as an asset.
      expect(result.layerTree.assets.length).toBeGreaterThan(0)
    },
    60_000,
  )
})
