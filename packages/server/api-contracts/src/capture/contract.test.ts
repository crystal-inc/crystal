import { describe, expect, it } from 'vitest'
import { MAX_CAPTURE_VIEWPORT_WIDTH, ViewportSchema } from './contract'

describe('capture viewport', () => {
  it('defaults to a 1440px full-height render', () => {
    expect(ViewportSchema.parse({})).toEqual({ width: 1440, fullHeight: true })
  })

  it('accepts widths up to the cap', () => {
    expect(ViewportSchema.parse({ width: MAX_CAPTURE_VIEWPORT_WIDTH }).width).toBe(4096)
  })

  it.each([MAX_CAPTURE_VIEWPORT_WIDTH + 1, 1_000_000, 0, -1, 1.5])('refuses width %s', (width) => {
    expect(ViewportSchema.safeParse({ width }).success).toBe(false)
  })
})
