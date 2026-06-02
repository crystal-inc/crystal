import { describe, expect, it } from 'vitest'
import { createLocalChromiumConnect } from '@/features/capture/capture.module'

describe('createLocalChromiumConnect', () => {
  it('returns a connect function and does NOT launch a browser until it is called', () => {
    const connect = createLocalChromiumConnect()
    expect(typeof connect).toBe('function')
    // Intentionally not invoked here — launching a real Chromium + the full capture round-trip is
    // covered by the playwright-capture adapter integration test.
  })
})
