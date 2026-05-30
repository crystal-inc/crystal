import { describe, expect, it } from 'vitest'
import { ORPCError } from '@orpc/server'
import { AppError } from '@/shared/errors/base-error'
import { withOrpcErrorMapping, withStreamErrorMapping } from '@/platform/http/orpcError'

/** A test-local domain error with a non-default code + status, to prove the mapping is faithful. */
class TeapotError extends AppError {
  readonly code = 'IM_A_TEAPOT'
  readonly httpStatus = 418
}

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const chunk of source) out.push(chunk)
  return out
}

describe('withOrpcErrorMapping', () => {
  it('returns the handler result when nothing throws', async () => {
    await expect(withOrpcErrorMapping(() => 'ok')).resolves.toBe('ok')
    await expect(withOrpcErrorMapping(async () => 42)).resolves.toBe(42)
  })

  it('maps a thrown AppError to an ORPCError with the same code + status + message', async () => {
    const run = withOrpcErrorMapping(() => {
      throw new TeapotError('short and stout')
    })
    await expect(run).rejects.toBeInstanceOf(ORPCError)
    await expect(run).rejects.toMatchObject({ code: 'IM_A_TEAPOT', status: 418, message: 'short and stout' })
  })

  it('rethrows a non-AppError unchanged', async () => {
    const boom = new RangeError('not ours')
    await expect(withOrpcErrorMapping(() => Promise.reject(boom))).rejects.toBe(boom)
  })
})

describe('withStreamErrorMapping', () => {
  it('relays every chunk from the source iterable', async () => {
    async function* src() {
      yield 1
      yield 2
      yield 3
    }
    expect(await collect(withStreamErrorMapping(() => src()))).toEqual([1, 2, 3])
  })

  it('maps an AppError thrown mid-stream to an ORPCError', async () => {
    async function* src() {
      yield 1
      throw new TeapotError('mid-stream')
    }
    const run = collect(withStreamErrorMapping(() => src()))
    await expect(run).rejects.toBeInstanceOf(ORPCError)
    await expect(run).rejects.toMatchObject({ code: 'IM_A_TEAPOT', status: 418 })
  })

  it('maps an AppError thrown while opening the stream', async () => {
    const run = collect(
      withStreamErrorMapping<number>(() => {
        throw new TeapotError('open failed')
      }),
    )
    await expect(run).rejects.toMatchObject({ code: 'IM_A_TEAPOT', status: 418 })
  })

  it('rethrows a non-AppError thrown mid-stream unchanged', async () => {
    const boom = new TypeError('not ours')
    async function* src() {
      yield 1
      throw boom
    }
    await expect(collect(withStreamErrorMapping(() => src()))).rejects.toBe(boom)
  })
})
