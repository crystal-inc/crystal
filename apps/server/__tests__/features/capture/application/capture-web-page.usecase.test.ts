import { describe, expect, it, vi } from 'vitest'
import type { Logger } from 'pino'
import type { BrowserCapturePort } from '@/features/capture/domain/ports/browser-capture.port'
import { createCaptureWebPageUseCase } from '@/features/capture/application/capture-web-page.usecase'

const fakeResult = {
  layerTree: { root: { kind: 'frame', name: 'b', rect: { x: 0, y: 0, width: 1, height: 1 }, opacity: 1, fills: [], cornerRadius: 0, children: [] }, assets: [] },
  warnings: [],
  metrics: { captureMs: 1, viewportWidth: 1440 },
} as const

// Minimal capturing logger — records info/warn so we can assert the use-case's observability.
function makeLogger() {
  return { info: vi.fn(), warn: vi.fn() }
}

describe('captureWebPage use-case', () => {
  it('validates the URL then delegates to the port, and logs a summary', async () => {
    const port: BrowserCapturePort = { capture: vi.fn().mockResolvedValue(fakeResult) }
    const logger = makeLogger()
    const useCase = createCaptureWebPageUseCase({ browserCapture: port, logger: logger as unknown as Logger })
    const result = await useCase({ url: 'https://example.com', viewport: { width: 1440, fullHeight: true } })
    expect(result).toBe(fakeResult)
    expect(port.capture).toHaveBeenCalledOnce()
    expect(logger.info).toHaveBeenCalledOnce()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('rejects an unsafe URL WITHOUT calling the port, and logs a warn', async () => {
    const port: BrowserCapturePort = { capture: vi.fn() }
    const logger = makeLogger()
    const useCase = createCaptureWebPageUseCase({ browserCapture: port, logger: logger as unknown as Logger })
    await expect(
      useCase({ url: 'http://169.254.169.254/', viewport: { width: 1440, fullHeight: true } }),
    ).rejects.toThrow(/UNSAFE_URL|unsafe/i)
    expect(port.capture).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledOnce()
    expect(logger.info).not.toHaveBeenCalled()
  })
})
