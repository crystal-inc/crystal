---
name: "@repo/eslint-config architecture"
description: "Architecture and API docs for @repo/eslint-config"
globs: "packages/tooling/eslint-config/**"
applyTo: "packages/tooling/eslint-config/**"
---

# @repo/eslint-config

Shared ESLint configuration used across the monorepo. Four flavors covering
the use cases that exist today:

| Variant          | Use for                                              | Layered on top of                                                                                           |
| ---------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `base`           | Pure-TS packages (`engine`, `renderer`, `workspace`) | `@eslint/js` recommended + `typescript-eslint` recommended + `eslint-config-prettier` + Turbo env-vars rule |
| `react-internal` | React component libraries (`ui-kit`)                 | `base` + `eslint-plugin-react` + `eslint-plugin-react-hooks`                                                |
| `next-js`        | Next.js apps (none yet)                              | `base` + Next.js plugin                                                                                     |
| `server`         | Hexagonal backend applications (`apps/server`)       | `base` + `eslint-plugin-boundaries` dependency-direction enforcement                                        |

Each variant is exported as a named `config` array so flat-config consumers can
spread or re-export it directly.

The `server` variant's only consumer, `apps/server`, lives in the private
`glaze-server` submodule — `apps/server` is a symlink into
`.private/glaze-server`. The variant is published from this package either way;
without access to that repository nothing in the monorepo consumes it.

## Usage

Re-export, no per-package overrides unless there's a specific reason:

```js
// packages/<name>/eslint.config.js
export { config as default } from "@repo/eslint-config/base";
```

For React libraries:

```js
export { config as default } from "@repo/eslint-config/react-internal";
```

For the backend:

```js
export { config as default } from "@repo/eslint-config/server";
```

The server variant classifies `domain`, `application`, `adapters`, `platform`,
`shared`, and `main` source elements and rejects production imports that point
against the documented dependency direction. Tests are excluded so integration
fixtures can compose a complete slice.

## Conventions baked into `base`

- **`@typescript-eslint/no-unused-vars`** ignores `^_`-prefixed args / vars /
  caught errors. The `_inset` / `_event` / `_canvas` style is the project
  convention for intentionally-ignored parameters in abstract-method overrides.
- **`@typescript-eslint/no-explicit-any`** is **disabled inside `**tests**/**`and`\*.test.{ts,tsx}`\*\* — fixture flexibility wins over strict typing in
  test code. Production code still gets the warning.
- **`turbo/no-undeclared-env-vars`** stays on. Add new env vars to
  `turbo.json#globalEnv` rather than disabling the rule.
- **`only-warn`** flips every rule to `"warn"` — combined with
  `--max-warnings 0` in each package's `lint` script, every warning still
  fails CI but you can see all of them at once.

## Adding rules

Per-package `eslint.config.js` should stay a one-line re-export. If a rule
genuinely needs to differ for a package, add an override block locally — but
prefer pushing the change into `@repo/eslint-config/base` so every package
gets it.
