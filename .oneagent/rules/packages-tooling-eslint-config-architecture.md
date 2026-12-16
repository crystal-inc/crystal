---
name: "@repo/eslint-config architecture"
description: "Architecture and API docs for @repo/eslint-config"
globs: "packages/tooling/eslint-config/**"
applyTo: "packages/tooling/eslint-config/**"
paths:
  - "packages/tooling/eslint-config/**"
---

# @repo/eslint-config

Shared ESLint configuration used across the monorepo. Four flavors covering
the use cases that exist today:

| Variant          | Use for                                              | Layered on top of                                                                                           |
| ---------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `base`           | Pure-TS packages (`engine`, `renderer`, `workspace`) | `@eslint/js` recommended + `typescript-eslint` recommended + `eslint-config-prettier` + Turbo env-vars rule |
| `react-internal` | React component libraries (`ui-kit`)                 | `base` + `eslint-plugin-react` + `eslint-plugin-react-hooks`                                                |
| `next-js`        | Next.js apps (`apps/landing`)                        | `base` + Next.js plugin + the `jsx-a11y` checks of `eslint-config-next`                                     |
| `server`         | Hexagonal backend applications (`apps/server`)       | `base` + `eslint-plugin-boundaries` dependency-direction enforcement                                        |

Each variant is exported as a named `config` array so flat-config consumers can
spread or re-export it directly.

The `server` variant's only consumer, `apps/server`, lives in the private
`crystal-server` submodule: `apps/server` is a symlink into
`.private/crystal-server`. The variant is published from this package either way;
without access to that repository nothing in the monorepo consumes it.

## Usage

Re-export, no per-package overrides unless there's a specific reason:

```js
// packages/<name>/eslint.config.js
export { config as default } from '@repo/eslint-config/base';
```

For React libraries:

```js
export { config as default } from '@repo/eslint-config/react-internal';
```

For the backend:

```js
export { config as default } from '@repo/eslint-config/server';
```

The server variant classifies `domain`, `application`, `adapters`, `platform`,
`shared`, and `main` source elements and rejects production imports that point
against the documented dependency direction. Tests are excluded so integration
fixtures can compose a complete slice.

## `transform-guard`: a repo-wide rule with a per-package file list

`./transform-guard` is not a variant; it is one rule composed on top of one.
`canonicalTransformGuard(files)` returns a flat-config block that forbids, in the
files it is given, both hand-rolled trigonometry (`Math.sin`/`cos`/`PI`/…, plus
aliasing `Math`) and SVG/CSS named shear operations (`skewX(…)` / `skewY(…)`,
matched in strings and template literals as well as as calls).

```js
// packages/<name>/eslint.config.js
import { config as base } from '@repo/eslint-config/base';
import { canonicalTransformGuard } from '@repo/eslint-config/transform-guard';

export default [...base, canonicalTransformGuard(['src/geometry/bounds.ts'])];
```

It exists because "`transformAffine` is the only place a node transform becomes a
matrix" is a claim about the SHAPE of the code, which no test over inputs and
outputs can hold: a second hand-rolled converter agrees with the canonical one on
every rectangle and diverges only once a node is sheared, silently. The rule is
repo-wide but the file LIST is the package's, because only the package knows
which of its files handle node transforms, and "does trigonometry" is not the
same claim as "builds a node's basis" (a gradient axis and a star's vertices are
angle math that belongs where it is).

The lists live in `@repo/engine` and `@repo/renderer` (and, for the CSS
accessibility mirror, `@repo/product`), each with its own note on what is absent
and why. Consumers of this package's `lint` script get the guard as a warning
like every other rule; the packages that run `--max-warnings 0` get it as a
build failure.

The one thing the rule cannot express is ARITY: it can ban a default value on a
`skew` parameter but cannot assert the parameter still exists. That half is a
two-line `*.types.test.ts` per entry point, checked by the compiler.

## Conventions baked into `base`

- **`compatibility/owner-ingress`** keeps historical code at its owner. UI,
  domain and editor operations cannot import `compatibility/`; other production callers use the
  public `compatibility/index` or `compatibility/<contract>/index`. Historical
  handlers cannot import React/UI, including `@repo/ui-kit` and `@repo/shared/react`.
  Tests can inspect old implementations. Literal imports, TypeScript import types,
  re-exports, dynamic imports and `require` are checked; this is an import
  guard, not a semantic compatibility or security proof. Authoring examples live
  in [`docs/compatibility/frontend.md`](../../../docs/compatibility/frontend.md).
  `pnpm --filter @repo/eslint-config test` exercises the guard through ESLint.

- **`private-server/no-import`** keeps public code, tests included, off the
  private server: no import may resolve into `apps/server` or
  `.private/crystal-server`, or name the `server` workspace package. A checkout
  without crystal-server access (public CI among them) cannot resolve them.
  Depend on the contract in `@repo/api-contracts` or a local fake; a test that
  verifies server code lives in crystal-server. Files inside the server itself
  are exempt.

- **`@typescript-eslint/no-unused-vars`** ignores `^_`-prefixed args / vars /
  caught errors. The `_inset` / `_event` / `_canvas` style is the project
  convention for intentionally-ignored parameters in abstract-method overrides.
- **`@typescript-eslint/no-explicit-any`** is **disabled inside `**tests**/**`and`\*.test.{ts,tsx}`\*\*: fixture flexibility wins over strict typing in
  test code. Production code still gets the warning.
- **`turbo/no-undeclared-env-vars`** stays on. Add new env vars to
  `turbo.json#globalEnv` rather than disabling the rule.
- **`only-warn`** flips every rule to `"warn"`; combined with
  `--max-warnings 0` in each package's `lint` script, every warning still
  fails CI but you can see all of them at once.

## Adding rules

Per-package `eslint.config.js` should stay a one-line re-export. If a rule
genuinely needs to differ for a package, add an override block locally, but
prefer pushing the change into `@repo/eslint-config/base` so every package
gets it.

A rule whose SUBSTANCE is repo-wide but whose SCOPE is per-package is the third
case, and `transform-guard` is its shape: the rule and its message text are
defined once here, and the package supplies only the list of files it applies
to. Reach for that before writing a second copy of a rule in a sibling package.
