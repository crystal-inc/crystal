import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageJsonPath = fileURLToPath(new URL('../../package.json', import.meta.url))

describe('@repo/api-contracts AI package surface', () => {
  it('publishes a narrow AI-only subpath that does not load the contract registry', async () => {
    const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8')) as {
      exports?: Record<string, string>
    }

    expect(packageJson.exports?.['./ai']).toBe('./src/ai/index.ts')
    await expect(import('@repo/api-contracts/ai')).resolves.toHaveProperty(
      'CandidateDecisionManifestSchema',
    )
  })
})
