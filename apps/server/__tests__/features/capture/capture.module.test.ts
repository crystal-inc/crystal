import { describe, expect, it, vi } from 'vitest'
import { createBrowserbaseConnect } from '../../../src/features/capture/capture.module'
import { createLogger } from '../../../src/shared/observability/logger'
import type { SecretName, SecretsProvider } from '../../../src/shared/secrets/secrets.port'

describe('createBrowserbaseConnect', () => {
  it('resolves Browserbase credentials through the SecretsProvider seam (not config directly)', () => {
    const requireFn = vi.fn((name: SecretName): string => `value-for-${name}`)
    const secrets: SecretsProvider = { get: () => undefined, require: requireFn }

    // Building the wrapper must read BOTH creds via `require`. This pins the seam: a future swap to
    // a secrets manager (Vault / AWS-SM) is one adapter registration, with capture untouched.
    // (We do not invoke the returned connect fn — that would contact Browserbase.)
    createBrowserbaseConnect(secrets, createLogger('silent'))

    expect(requireFn).toHaveBeenCalledWith('BROWSERBASE_API_KEY')
    expect(requireFn).toHaveBeenCalledWith('BROWSERBASE_PROJECT_ID')
  })
})
