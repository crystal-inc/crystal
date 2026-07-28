/**
 * Generates `apps/server/openapi.json` from the shared oRPC contract.
 *
 * This is the non-TS escape hatch: TypeScript consumers use the typed RPC
 * client, while other languages consume this generated OpenAPI document.
 * Run via `pnpm server:export:openapi`. The output is a build
 * artifact (gitignored), so regenerate it whenever the contract changes.
 */
import { writeFileSync } from 'node:fs'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { apiContract } from '@repo/api-contracts'
import { frontierRunContract } from '../src/contracts/frontier-run'

const generator = new OpenAPIGenerator({
  // zod is v3 -> the converter lives at `@orpc/zod` (NOT `@orpc/zod/zod4`).
  schemaConverters: [new ZodToJsonSchemaConverter()],
})

/**
 * The shared `apiContract` covers the contracts published from `@repo/api-contracts`; the
 * frontier-run namespace is owned by this server tree, so it is merged in here. The keys mirror
 * `main/router.ts`, which is what the wire paths derive from.
 */
const spec = await generator.generate(
  { ...apiContract, frontierRun: frontierRunContract },
  { info: { title: 'glaze API', version: '0.1.0' } },
)

writeFileSync('openapi.json', JSON.stringify(spec, null, 2))
console.log('wrote openapi.json')
