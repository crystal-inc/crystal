import { describe, expect, it, vi } from 'vitest'
import type { SecretName, SecretsProvider } from '@/shared/secrets/secrets.port'
import { StockPhotoSearchFailedError } from '@/features/stock-photos/domain/stock-photo.errors'
import { createPexelsAdapter } from '@/features/stock-photos/adapters/outbound/pexels.adapter'

function fakeSecrets(table: Partial<Record<SecretName, string>>): SecretsProvider {
  return {
    get: (name) => table[name],
    require: (name) => {
      const v = table[name]
      if (v === undefined) throw new Error(`missing ${name}`)
      return v
    },
  }
}

const pexelsBody = {
  photos: [
    {
      width: 1200,
      height: 800,
      alt: 'a mountain',
      src: { large2x: 'https://images.pexels.com/a-large2x.jpg', large: 'https://images.pexels.com/a-large.jpg' },
    },
  ],
}

function okResponse(json: unknown): Response {
  return { ok: true, status: 200, json: async () => json } as unknown as Response
}

describe('pexels adapter', () => {
  it('reads PEXELS_API_KEY via SecretsProvider.require, sends it as Authorization, maps photos', async () => {
    const requireSpy = vi.fn((name: SecretName) => (name === 'PEXELS_API_KEY' ? 'pex_key' : ''))
    const secrets: SecretsProvider = { get: () => undefined, require: requireSpy }
    const fetchImpl = vi.fn(async () => okResponse(pexelsBody)) as unknown as typeof fetch

    const adapter = createPexelsAdapter({ secrets, fetchImpl })
    const photos = await adapter.search('mountain', { orientation: 'landscape', perPage: 5 })

    expect(requireSpy).toHaveBeenCalledWith('PEXELS_API_KEY')
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] ?? []
    expect(String(url)).toContain('https://api.pexels.com/v1/search')
    expect(String(url)).toContain('query=mountain')
    expect(String(url)).toContain('per_page=5')
    expect(String(url)).toContain('orientation=landscape')
    expect((init as RequestInit).headers).toEqual({ Authorization: 'pex_key' })

    expect(photos).toEqual([
      {
        url: 'https://images.pexels.com/a-large2x.jpg',
        width: 1200,
        height: 800,
        alt: 'a mountain',
        provider: 'pexels',
      },
    ])
  })

  it('throws StockPhotoSearchFailedError on a non-ok response', async () => {
    const secrets = fakeSecrets({ PEXELS_API_KEY: 'pex_key' })
    const fetchImpl = vi.fn(
      async () => ({ ok: false, status: 429, json: async () => ({}) }) as unknown as Response,
    ) as unknown as typeof fetch

    const adapter = createPexelsAdapter({ secrets, fetchImpl })
    await expect(adapter.search('x', {})).rejects.toBeInstanceOf(StockPhotoSearchFailedError)
  })

  it('throws StockPhotoSearchFailedError when fetch rejects', async () => {
    const secrets = fakeSecrets({ PEXELS_API_KEY: 'pex_key' })
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch

    const adapter = createPexelsAdapter({ secrets, fetchImpl })
    await expect(adapter.search('x', {})).rejects.toBeInstanceOf(StockPhotoSearchFailedError)
  })
})
