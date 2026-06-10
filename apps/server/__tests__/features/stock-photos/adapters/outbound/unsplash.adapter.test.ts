import { describe, expect, it, vi } from 'vitest'
import type { SecretName, SecretsProvider } from '@/shared/secrets/secrets.port'
import { StockPhotoSearchFailedError } from '@/features/stock-photos/domain/stock-photo.errors'
import { createUnsplashAdapter } from '@/features/stock-photos/adapters/outbound/unsplash.adapter'

const unsplashBody = {
  results: [
    {
      width: 800,
      height: 800,
      alt_description: 'a team',
      urls: { regular: 'https://images.unsplash.com/a-regular.jpg', full: 'https://images.unsplash.com/a-full.jpg' },
    },
  ],
}

function okResponse(json: unknown): Response {
  return { ok: true, status: 200, json: async () => json } as unknown as Response
}

describe('unsplash adapter', () => {
  it('reads UNSPLASH_ACCESS_KEY via require, sends Client-ID header, maps + remaps square→squarish', async () => {
    const requireSpy = vi.fn((name: SecretName) => (name === 'UNSPLASH_ACCESS_KEY' ? 'uns_key' : ''))
    const secrets: SecretsProvider = { get: () => undefined, require: requireSpy }
    const fetchImpl = vi.fn(async () => okResponse(unsplashBody)) as unknown as typeof fetch

    const adapter = createUnsplashAdapter({ secrets, fetchImpl })
    const photos = await adapter.search('business team', { orientation: 'square' })

    expect(requireSpy).toHaveBeenCalledWith('UNSPLASH_ACCESS_KEY')
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] ?? []
    expect(String(url)).toContain('https://api.unsplash.com/search/photos')
    expect(String(url)).toContain('query=business+team')
    expect(String(url)).toContain('orientation=squarish')
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Client-ID uns_key' })

    expect(photos).toEqual([
      {
        url: 'https://images.unsplash.com/a-regular.jpg',
        width: 800,
        height: 800,
        alt: 'a team',
        provider: 'unsplash',
      },
    ])
  })

  it('throws StockPhotoSearchFailedError on a non-ok response', async () => {
    const secrets: SecretsProvider = { get: () => undefined, require: () => 'uns_key' }
    const fetchImpl = vi.fn(
      async () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response,
    ) as unknown as typeof fetch

    const adapter = createUnsplashAdapter({ secrets, fetchImpl })
    await expect(adapter.search('x', {})).rejects.toBeInstanceOf(StockPhotoSearchFailedError)
  })
})
