# Optional AI Workspace Bootstrap

## Goal

A developer starting from a fresh clone or worktree runs only:

```bash
pnpm install
```

When the private `glaze-ai` submodule is available, this command must initialize
it and install the newly exposed `@repo/ai` workspace. When the developer cannot
access the private submodule, the command must finish successfully with a clear
warning and leave AI-dependent workflows unavailable.

## Current failure

The root workspace discovers packages before lifecycle scripts run. On a fresh
checkout, the first install therefore sees the public workspaces but not
`packages/ai`, whose target lives in the uninitialized submodule. The current
root `postinstall` initializes the submodule after dependency resolution, so
`@repo/ai` appears too late to receive its `node_modules`.

Moving initialization to `preinstall` does not help: pnpm has already discovered
the workspace graph before executing `preinstall`. Calling an unguarded second
`pnpm install` from `postinstall` recursively runs the root `postinstall`.

The root lockfile is also stale relative to the recorded submodule commit:
`packages/ai/package.json` declares `eslint`, but the `packages/ai` importer in
the root `pnpm-lock.yaml` does not.

## Design

The root `package.json` delegates `postinstall` orchestration to a small,
testable script.

On its outer invocation, the script:

1. Synchronizes generated repository rules.
2. Attempts to initialize the submodule and restore workspace links.
3. If initialization fails and the private package path
   `.private/glaze-ai/packages/ai/package.json` is unavailable, prints a warning
   that AI features are unavailable and exits successfully.
4. If initialization fails while the private AI package exists, propagates the
   failure instead of hiding a real setup or public-link integrity error.
5. If `packages/ai/node_modules` already exists, exits successfully without
   another install.
6. Otherwise starts one root `pnpm install --frozen-lockfile` with a dedicated
   re-entry environment flag.

On a re-entered invocation, the script sees the flag and exits immediately.
This prevents recursion while allowing the nested pnpm run to execute normal
dependency lifecycle scripts. The nested run re-discovers the workspace graph
after submodule initialization and installs all 20 workspaces, including
`@repo/ai`.

`packages/ai/node_modules` is the readiness path. It is the public workspace
path used by the root monorepo and resolves through the tracked symlink to
`.private/glaze-ai/packages/ai/node_modules`. The submodule root
`.private/glaze-ai/node_modules` is intentionally not used because the
submodule is not installed as a separate pnpm workspace.

## Lockfile

Regenerate the root `pnpm-lock.yaml` with the recorded submodule initialized.
The resulting `packages/ai` importer must include the `eslint` development
dependency. Both the outer and nested install can then use frozen-lockfile
validation.

## Error handling

- Missing submodule access: warn, return success, skip the nested install.
- Available submodule with a setup/link failure: return failure.
- Available submodule with an outdated lockfile: return failure.
- Nested install failure: return failure.
- Re-entry flag present: return success without setup or another install.

## Tests

Add focused tests for the postinstall orchestration:

1. A missing private AI package whose initialization remains unavailable
   produces a warning and exits successfully.
2. An available AI workspace without `packages/ai/node_modules` performs
   exactly one guarded nested install.
3. An available AI workspace with `packages/ai/node_modules` does not perform a
   nested install.
4. A re-entered invocation does not run setup or another install.
5. A setup failure with an available private AI package, including a failure to
   restore the public `packages/ai` link, is propagated.

Verification also includes:

- a frozen root install,
- the focused orchestration tests,
- the `@repo/ai` test suite,
- confirmation that `packages/ai/node_modules` exists after a fresh-path
  bootstrap simulation.
