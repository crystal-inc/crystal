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
`crystal-server` submodule — `apps/server` is a symlink into
`.private/crystal-server`. The variant is published from this package either way;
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

## `transform-guard` — a repo-wide rule with a per-package file list

`./transform-guard` is not a variant; it is one rule composed on top of one.
`canonicalTransformGuard(files)` returns a flat-config block that forbids, in the
files it is given, both hand-rolled trigonometry (`Math.sin`/`cos`/`PI`/…, plus
aliasing `Math`) and SVG/CSS named shear operations (`skewX(…)` / `skewY(…)`,
matched in strings and template literals as well as as calls).

```js
// packages/<name>/eslint.config.js
import { config as base } from "@repo/eslint-config/base";
import { canonicalTransformGuard } from "@repo/eslint-config/transform-guard";

export default [...base, canonicalTransformGuard(["src/geometry/bounds.ts"])];
```

It exists because "`transformAffine` is the only place a node transform becomes a
matrix" is a claim about the SHAPE of the code, which no test over inputs and
outputs can hold: a second hand-rolled converter agrees with the canonical one on
every rectangle and diverges only once a node is sheared, silently. The rule is
repo-wide but the file LIST is the package's, because only the package knows
which of its files handle node transforms — and "does trigonometry" is not the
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

## `prototype-chain-guard` — the same shape, for a different silent defect

`./prototype-chain-guard` is the second rule of that kind, and it exists because
the same defect had been fixed five times and recurred seven — twice inside one
run, once in the same hand three commits apart.

The defect: a table keyed by an untrusted string is a plain object, so it answers
to `toString`, `constructor`, `hasOwnProperty` and `__proto__` whatever it was
declared to hold. Every guard the author wrote is a falsy check, and what comes
back off `Object.prototype` is a truthy `Function`, so the guard passes. What
flowed on was, in real cases: a function called as a setter that silently dropped
the write; a value handed to `.map` that crashed a build tool shipped for other
people's plugins; a stringified native function rendered to a designer as "…is
not a capability this build carries"; and a node handle that was really the
transaction.

Type-checking cannot close it. `noUncheckedIndexedAccess` is on for every tree
this guards and is load-bearing in the WRONG direction — it demands exactly the
`undefined` guard a prototype member walks through, manufacturing the appearance
of safety where there is none. A shared helper cannot close it either: the
correct helper has been written twice here, and both times a sibling call site in
the same file read the table directly.

```js
import { canonicalPrototypeChainGuard } from "@repo/eslint-config/prototype-chain-guard";

export default [...base, canonicalPrototypeChainGuard(["src/**/*.ts"])];
```

Four shapes, and the third and fourth are where the design differs from the
obvious one:

1. a widening **cast** at a computed read or write — `(TABLE as Record<string,
X>)[key]`, in either position. A cast is what an author reaches for when the key
   is wider than the table's own keys, which is to say exactly when it is
   untrusted;
2. `k in TABLE` with a non-literal `k`. The literal form is excluded, because
   `'node' in change` is TypeScript's supported narrowing idiom;
3. `.hasOwnProperty(` on any receiver — `Object.prototype.hasOwnProperty.call`
   is deliberately still allowed, and `Object.hasOwn` preferred to both;
4. a plain object **declared** as `Record<string, …>` (or with an inline
   `string` index signature) and initialized as an object literal.

**The boundary is the corpus, not this list.** Every shape the rule catches and
every shape it is known to miss — with the reason for each miss — lives in
`__tests__/_prototypeChainCorpus.ts`, and `prototypeChainGuard.test.ts` lints all
of them and proves the label. That is deliberate rather than tidy: this README
and the rule's docblock both used to say the dictionary was matched "declared or
cast", and no cast-target selector had ever been written. The claim survived
because there was nothing able to disagree with it. Prose describing a rule is a
second copy of the rule; a corpus is the rule.

The cast-target selector was subsequently built and measured before the claim was
resolved either way. Across all three guarded trees it found six live instances
and every one was a false positive — a live figma node, two `Object.hasOwn`-gated
reads, two `unknown` narrowings inside type guards, and a `Set`-gated loop — and
the remedy it would print ("make it a `Map`") is impossible at five of the six,
because a cast re-describes an object somebody else built. So the rule keeps the
cast at the USE, where the key can be seen, and the two-statement spelling is a
committed `MISSED` entry rather than an unexamined gap.

The fourth carries both the read half and the computed-**assignment** half, and
it is stated at the DECLARATION rather than at each use because that is the only
place the distinction is visible. `SYNC_PROPERTY_CAPABILITY[name]` where `name`
is one of twenty-seven literal property names is total — the compiler proves it —
while `SCALAR_SETTERS[prop]` where the table is `Record<string, ScalarSetter>` is
the defect, and the two lines look identical. The same is true of `acc[k] = v`:
unscoped, it flags a write into `{ [K in SyncProperty]?: T }` that cannot be
wrong, and a rule that is wrong half the time acquires disable comments and stops
existing. Its declaration says which it is.

The message prefers `Map`/`Set` over `Object.hasOwn`, and that ordering is what
the evidence says: every table in these trees that has never had this bug is
already a `Map` or a `Set`, and every one that has had it was a plain object with
a correct-looking guard in front. `Object.hasOwn` fixes the line; a `Map` fixes
the table, and all seven recurrences happened at the next line.

What it deliberately does not reach: a value TYPED as a narrow union that nothing
validated at runtime. That is a validation gap and it wants a parser, not a
lookup rule. `for…in` is not held either — the `in` selector targets the binary
operator, and a `ForInStatement` is a different node. All three guarded trees
have zero of them, and that is a fact about the trees rather than a guarantee
from the rule; both are `MISSED` entries with their reasons.

## No guard writes a shared rule id

Flat config **replaces** a rule's options rather than merging them. Two config
blocks that both write `no-restricted-syntax` and both match a file do not add
up: the later one wins outright and the earlier guard is off for that file,
silently, with nothing in either config saying so.

Both guards used to write exactly that rule, and `packages/client/product`
composes both — so the second one would have switched the canonical-transform
guard off in the package whose accessibility mirror it was written for.

So each guard takes a NAMESPACE and gets its own rule instead:

| Guard | Rule id |
| --- | --- |
| `transform-guard` | `canonical-transform/restricted-syntax` (plus core `no-restricted-properties`) |
| `prototype-chain-guard` | `prototype-chain/restricted-syntax` |

`./restricted-syntax` is the shared mechanism — a small namespaced clone of
core's rule, written here rather than borrowed through
`eslint/use-at-your-own-risk`, because a guard the builds depend on should not be
pinned to an API whose name says not to depend on it. A third guard calls
`restrictedSyntaxUnder("its-namespace", restrictions)` and inherits the property.

Two consequences worth knowing:

- an `eslint-disable` comment must name the NAMESPACED id
  (`// eslint-disable-next-line prototype-chain/restricted-syntax -- …`), and one
  naming `no-restricted-syntax` now silently does nothing;
- `no-restricted-properties` is still on the core id, which is safe only while
  `transform-guard` is its one writer. A second guard needing it takes a
  namespace the same way. `__tests__/guardComposition.test.ts` is what would
  catch a lapse: it composes every guard over ONE file list — the worst case,
  full overlap — and expects a report from each.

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

  It does this by patching `Linter.prototype.verify` when the module loads, so it
  is not a severity a config can opt out of: a guard declared `"error"` still
  arrives as a warning, and a package whose `lint` script omits
  `--max-warnings 0` cannot fail on it at all. `@repo/product` is such a package
  today (90 pre-existing warnings), so its guards are enforced by a test that
  lints the guarded sources and expects nothing, not by its `lint` script. A new
  guard composed into a package should check which of the two that package has.

## Adding rules

Per-package `eslint.config.js` should stay a one-line re-export. If a rule
genuinely needs to differ for a package, add an override block locally — but
prefer pushing the change into `@repo/eslint-config/base` so every package
gets it.

A rule whose SUBSTANCE is repo-wide but whose SCOPE is per-package is the third
case, and `transform-guard` is its shape: the rule and its message text are
defined once here, and the package supplies only the list of files it applies
to. Reach for that before writing a second copy of a rule in a sibling package.
