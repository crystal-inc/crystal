import { describe, expect, it, vi } from 'vitest'
import { ConfigError } from '@/shared/errors/base-error'
import {
  ProviderError,
  RateLimitError,
} from '@/features/ai/domain/ai.errors'
import type {
  CompletionRequest,
  RequestId,
} from '@/features/ai/domain/ai.types'
import {
  MOONSHOT_PINNED_MODEL,
  MOONSHOT_USER_AGENT,
  createMoonshotLlmAdapter,
  type FetchLike,
} from '@/features/ai/adapters/outbound/moonshot-llm.adapter'
import { priceCompletion } from '@/features/ai/domain/pricing'
import type { SecretsProvider } from '@/shared/secrets/secrets.port'

const secrets: SecretsProvider = {
  get: () => 'sk-test',
  require: () => 'sk-test',
}

const request: CompletionRequest = {
  provider: 'moonshot',
  model: MOONSHOT_PINNED_MODEL,
  messages: [{ role: 'user', content: 'hi' }],
  params: { maxTokens: 64, temperature: 0.2 },
  requestId: 'req-1' as RequestId,
}

function fetchReturning(
  status: number,
  body: unknown,
): { fetch: FetchLike; calls: { url: string; init: Parameters<FetchLike>[1] }[] } {
  const calls: { url: string; init: Parameters<FetchLike>[1] }[] = []
  const fetchLike: FetchLike = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    }
  }
  return { fetch: fetchLike, calls }
}

const okBody = (extra: Record<string, unknown> = {}) => ({
  choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 },
  ...extra,
})

describe('moonshot completion adapter', () => {
  it('sends a pinned, OpenAI-shaped request with the required agent and bearer', async () => {
    const { fetch, calls } = fetchReturning(200, okBody())
    const adapter = createMoonshotLlmAdapter({
      secrets,
      fetch,
      baseUrl: 'https://example.test',
    })

    await adapter.complete(request)

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://example.test/v1/chat/completions')
    expect(calls[0]!.init.headers).toMatchObject({
      authorization: 'Bearer sk-test',
      'user-agent': MOONSHOT_USER_AGENT,
    })
    const sent = JSON.parse(calls[0]!.init.body) as Record<string, unknown>
    expect(sent).toMatchObject({
      model: MOONSHOT_PINNED_MODEL,
      max_tokens: 64,
      temperature: 0.2,
      stream: false,
      messages: [{ role: 'user', content: 'hi' }],
    })
    // Absent sampling knobs must not be sent as `undefined`.
    expect(sent).not.toHaveProperty('top_p')
    expect(sent).not.toHaveProperty('stop')
  })

  it('maps the completion, usage and finish reason', async () => {
    const { fetch } = fetchReturning(200, okBody())
    const adapter = createMoonshotLlmAdapter({ secrets, fetch })

    const response = await adapter.complete(request)

    expect(response).toMatchObject({
      requestId: 'req-1',
      provider: 'moonshot',
      content: 'hello',
      finishReason: 'stop',
      usage: { promptTokens: 12, completionTokens: 34, totalTokens: 46 },
    })
    expect(response.toolCalls).toEqual([])
  })

  it('parses tool calls and derives an id when the provider omits one', async () => {
    const { fetch } = fetchReturning(
      200,
      okBody({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  function: { name: 'create_frame', arguments: '{"width":10}' },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    )
    const adapter = createMoonshotLlmAdapter({ secrets, fetch })

    const response = await adapter.complete(request)

    expect(response.finishReason).toBe('toolCalls')
    expect(response.content).toBe('')
    expect(response.toolCalls).toEqual([
      { id: 'req-1-tool-0', name: 'create_frame', arguments: { width: 10 } },
    ])
  })

  it('refuses malformed tool arguments instead of running a tool with none', async () => {
    for (const args of ['{not json', '[1,2]', '"a string"']) {
      const { fetch } = fetchReturning(
        200,
        okBody({
          choices: [
            {
              message: {
                tool_calls: [{ function: { name: 't', arguments: args } }],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
      )
      const adapter = createMoonshotLlmAdapter({ secrets, fetch })
      await expect(adapter.complete(request)).rejects.toThrow(ProviderError)
    }
  })

  it('omits usage entirely when the provider reports none, so pricing stays unknown', async () => {
    for (const usage of [undefined, { total_tokens: 5 }]) {
      const { fetch } = fetchReturning(200, {
        choices: [{ message: { content: 'x' }, finish_reason: 'stop' }],
        ...(usage ? { usage } : {}),
      })
      const adapter = createMoonshotLlmAdapter({ secrets, fetch })

      const response = await adapter.complete(request)
      expect(response.usage).toBeUndefined()

      // The honesty chain end to end: no usage ⇒ never a settled zero.
      const priced = priceCompletion({
        provider: 'moonshot',
        model: request.model,
        usage: response.usage,
        branchIds: ['b1'],
        latencyMs: 1,
      })
      expect(priced).toMatchObject({
        costState: 'unknown',
        settledCostUsd: null,
      })
    }
  })

  it('separates a rate limit from every other provider fault', async () => {
    const limited = fetchReturning(429, 'slow down')
    await expect(
      createMoonshotLlmAdapter({ secrets, fetch: limited.fetch }).complete(request),
    ).rejects.toThrow(RateLimitError)

    const failed = fetchReturning(500, 'boom')
    await expect(
      createMoonshotLlmAdapter({ secrets, fetch: failed.fetch }).complete(request),
    ).rejects.toThrow(ProviderError)
  })

  it('rejects a non-JSON body and a choice-less body', async () => {
    const notJson = fetchReturning(200, 'not json at all')
    await expect(
      createMoonshotLlmAdapter({ secrets, fetch: notJson.fetch }).complete(request),
    ).rejects.toThrow(/non-JSON/i)

    const noChoice = fetchReturning(200, { choices: [] })
    await expect(
      createMoonshotLlmAdapter({ secrets, fetch: noChoice.fetch }).complete(request),
    ).rejects.toThrow(/no completion choice/i)
  })

  it('resolves the key at call time, not at construction', async () => {
    const require = vi.fn(() => {
      throw new ConfigError('missing secret MOONSHOT_API_KEY')
    })
    const adapter = createMoonshotLlmAdapter({
      secrets: { get: () => undefined, require } as unknown as SecretsProvider,
      fetch: fetchReturning(200, okBody()).fetch,
    })
    // Construction succeeded — the registry can list an unconfigured provider.
    expect(require).not.toHaveBeenCalled()
    await expect(adapter.complete(request)).rejects.toThrow(ConfigError)
  })

  it('lists exactly the pinned model', async () => {
    const adapter = createMoonshotLlmAdapter({ secrets })
    const models = await adapter.listModels()
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: MOONSHOT_PINNED_MODEL,
      provider: 'moonshot',
    })
  })
})
