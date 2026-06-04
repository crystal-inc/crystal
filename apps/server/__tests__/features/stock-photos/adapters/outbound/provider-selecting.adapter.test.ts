import { describe, expect, it, vi } from 'vitest'
import type { SecretName, SecretsProvider } from '@/shared/secrets/secrets.port'
import { NoStockPhotoProviderError } from '@/features/stock-photos/domain/stock-photo.errors'
import { createProviderSelectingAdapter } from '@/features/stock-photos/adapters/outbound/provider-selecting.adapter'

function secretsWith(table: Partial<Record<SecretName, string>>): SecretsProvider {
  return {
    get: (name) => table[name],
    require: (name) => {
      const v = table[name]
      if (v === undefined) throw new Error(`missing ${name}`)
      return v
    },
  }
}

function okResponse(json: unknown): Response {
  return { ok: true, status: 200, json: async () => json } as unknown as Response
}

describe('provider-selecting adapter', () => {
  it('prefers Pexels when its key is configured', async () => {
    const secrets = secretsWith({ PEXELS_API_KEY: 'pex', UNSPLASH_ACCESS_KEY: 'uns' })
    const fetchImpl = vi.fn(async () =>
      okResponse({ photos: [{ width: 10, height: 10, src: { large: 'https://x/p.jpg' } }] }),
    ) as unknown as typeof fetch

    const adapter = createProviderSelectingAdapter({ secrets, fetchImpl })
    const photos = await adapter.search('q', {})

    expect(photos[0]?.provider).toBe('pexels')
    expect(String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).toContain('pexels.com')
  })

  it('falls back to Unsplash when only its key is configured', async () => {
    const secrets = secretsWith({ UNSPLASH_ACCESS_KEY: 'uns' })
    const fetchImpl = vi.fn(async () =>
      okResponse({ results: [{ width: 10, height: 10, urls: { regular: 'https://x/u.jpg' } }] }),
    ) as unknown as typeof fetch

    const adapter = createProviderSelectingAdapter({ secrets, fetchImpl })
    const photos = await adapter.search('q', {})

    expect(photos[0]?.provider).toBe('unsplash')
    expect(String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).toContain('unsplash.com')
  })

  it('throws NoStockPhotoProviderError when neither key is configured', async () => {
    const secrets = secretsWith({})
    const fetchImpl = vi.fn() as unknown as typeof fetch

    const adapter = createProviderSelectingAdapter({ secrets, fetchImpl })
    await expect(adapter.search('q', {})).rejects.toBeInstanceOf(NoStockPhotoProviderError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
