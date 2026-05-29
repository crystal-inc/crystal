import { describe, expect, it, vi } from 'vitest'
import type { BrowserCapturePort } from '../../../../src/features/capture/domain/ports/browser-capture.port'
import { createCaptureWebPageUseCase } from '../../../../src/features/capture/application/capture-web-page.usecase'

const fakeResult = {
  layerTree: { root: { kind: 'frame', name: 'b', rect: { x: 0, y: 0, width: 1, height: 1 }, opacity: 1, fills: [], cornerRadius: 0, children: [] }, assets: [] },
  warnings: [],
  metrics: { captureMs: 1, viewportWidth: 1440 },
} as const

describe('captureWebPage use-case', () => {
  it('validates the URL then delegates to the port', async () => {
    const port: BrowserCapturePort = { capture: vi.fn().mockResolvedValue(fakeResult) }
    const useCase = createCaptureWebPageUseCase({ browserCapture: port })
    const result = await useCase({ url: 'https://example.com', viewport: { width: 1440, fullHeight: true } })
    expect(result).toBe(fakeResult)
    expect(port.capture).toHaveBeenCalledOnce()
  })

  it('rejects an unsafe URL WITHOUT calling the port', async () => {
    const port: BrowserCapturePort = { capture: vi.fn() }
    const useCase = createCaptureWebPageUseCase({ browserCapture: port })
    await expect(useCase({ url: 'http://169.254.169.254/', viewport: { width: 1440, fullHeight: true } })).rejects.toThrow(/UNSAFE_URL|unsafe/i)
    expect(port.capture).not.toHaveBeenCalled()
  })
})
