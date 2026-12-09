import { existsSync } from 'node:fs'
import { join } from 'node:path'

const SERVER = 'apps/server'
const hasServer = existsSync(join(import.meta.dirname, SERVER, 'package.json'))

export const hooks = {
  updateConfig(config) {
    // Refuse a version that lost the provenance its earlier releases had; releases older than
    // 30 days are exempt. Set here rather than in pnpm-workspace.yaml: there Dependabot would
    // re-check every lockfile entry against its 7-day cooldown and time out.
    config.trustPolicy = 'no-downgrade'
    config.trustPolicyIgnoreAfter = 43200

    // Without the private server, rewriting pnpm-lock.yaml would drop the server's entries.
    if (!hasServer) config.frozenLockfile = true
    return config
  },

  // `pnpm update`, `pnpm dedupe` and `--no-frozen-lockfile` rewrite the lockfile regardless.
  afterAllResolved(lockfile) {
    if (!hasServer && !lockfile.importers?.[SERVER]) {
      throw new Error(
        `This would drop ${SERVER} from pnpm-lock.yaml. Change dependencies with \`pnpm add\`.`,
      )
    }
    return lockfile
  },
}
