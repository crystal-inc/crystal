const { existsSync } = require('node:fs')
const { join } = require('node:path')

// Without the private server checkout pnpm cannot see apps/server, and an install that rewrites
// pnpm-lock.yaml would drop the server's entries from it. There the lockfile is frozen: `pnpm add`
// and `pnpm update` still edit it. With the server present (maintainers, Dependabot) pnpm runs
// as usual.
module.exports = {
  hooks: {
    updateConfig(config) {
      if (!existsSync(join(__dirname, 'apps/server/package.json'))) config.frozenLockfile = true
      return config
    },
  },
}
