# Frontend compatibility authoring

Components and current domain logic consume one current model. Adapt supported
historical inputs at their storage, transport or command owner. The shared
[compatibility policy](README.md) owns support, rollout and recovery decisions.

## Place code at its owner

```text
src/features/<feature>/
  compatibility/
    <contract>/
      index.ts          # boundary-facing entry: supported input -> current model
      v1/
        schema.ts       # frozen historical DTO and literal defaults
        execute.ts      # historical behavior, when conversion alone is insufficient

__tests__/features/<feature>/compatibility/
  <contract>/
    _fixtures.ts        # literal historical input with release/source provenance
    decode.test.ts
```

Small historical shapes may use one `v0.ts` instead of a directory. Shared
features follow the same layout at their owner; the working example is
[`shared/stores/compatibility/theme`](../../packages/client/product/src/shared/stores/compatibility/theme/index.ts).
Its theme-only input is accepted by the released 1.0.0 reader; `v0` names that
historical shape, not the Zustand envelope version or an app release.

Create a directory when its owner needs it. The agent/editor `.gitkeep` entries
reserve known upcoming owners; they register no handler or migration. Remove a
placeholder when real files occupy that directory. Do not invent future schema
versions, empty migration steps or a handler that silently accepts everything.

The existing repository/client calls the public `index.ts`. Components continue
to call the repository, not a historical adapter. Keep historical DTO unions and
default rules inside this module. Current writers emit the agreed current shape;
returning old writers still need their supported ingress and authorization.

## Data upgrades across skipped releases

Use `planVersionMigration` from `@repo/shared/compatibility` when an owner needs
an ordered version path. A registry has `family`, `minimumVersion`,
`currentVersion` and `steps`; each step has a stable `id`, `fromVersion` and
adjacent `toVersion`. The planner returns the original step objects in execution
order, so owners can attach their own typed converter. It performs no IO,
conversion, callback execution, copying or publication.

The planner validates every declared supported transition, including earlier
steps when current data opens, before returning
any steps. It rejects unsupported versions, duplicate IDs/source versions and
missing steps. Current data returns an empty plan. `VersionMigrationError.code`
distinguishes `INVALID_REGISTRY`, `UNSUPPORTED_VERSION` and `MISSING_STEP`.

Bundle every required transition from the oldest supported data version. Installing
app v5 may run data 1→2→3→4→5 without installing intermediate apps; data v3 runs only
the remaining steps. App, record, database and protocol versions are independent.

The owner validates input/output and publishes data plus its version through its
existing transaction/receipt/source fence before writers attach. Preserve IDs,
resources, original bytes and unsent work. Refuse unknown/future data without
overwriting it with a fallback. A disposable-cache reset needs its own explicit
policy. Do not run migrations during render or scan all stores on every edit.

Workspace documents already use this planner through their existing
[`planMigration`](../../packages/workspace/src/migrations/planMigration.ts), which
retains `DocumentMigrationError` codes/messages. Their format transformations and
publication remain in [`workspace/migrations`](../../packages/workspace/src/migrations/README.md).
Native SQLite and IndexedDB upgrades keep their existing owners and locks.

## Historical behavior and replay

An older request can require behavior that current code no longer exposes. Keep
that implementation in the owning contract's `compatibility/vN/execute.ts`,
behind its public entry. Select the admitted historical contract at execution
ingress; preserve actual authentication, document/account scope and cancellation.
The handler uses the existing command writer, IDs, receipts and recovery rather
than duplicating them or moving business orchestration into a JSON decoder.

Execute/recover one historical command, not every intermediate command version.
An old create-frame request cannot become an edit of its reference frame.
Retain the original journal decision and recover an already-landed effect;
do not change request meaning under a used operation ID. Hiding a legacy shape
from a new tool schema does not prove it is rejected by the execution parser.
If replay and fresh execution have different admission rules, establish trusted
contract/version provenance. The agent `.gitkeep` is not such a mechanism.

## Imports and evidence

Shared ESLint `base` enables `compatibility/owner-ingress`:

- UI (`.tsx`/`.jsx` and `ui/`), `domain/` and editor `operations/` import current interfaces, not compatibility modules.
- Other production callers enter through `compatibility/index` or
  `compatibility/<contract>/index`; historical files remain private to that owner.
- Compatibility code cannot import React, `@repo/ui-kit`, `@repo/shared/react` or `ui/`/`components/` modules.
- Tests and historical fixture directories can exercise version-specific code.

Use explicit `/index` imports for boundary entries. The pure
`@repo/shared/compatibility` package subpath is also an entry. The guard checks
literal imports (including TypeScript import types), re-exports, dynamic imports and `require`; it is not proof that
a converter preserves semantics, a general alias resolver or an authorization
mechanism. Run lint with the package's `--max-warnings 0` policy.

Tests cross the actual repository/open/execution entry: all supported starting
versions, current no-op, missing/future/corrupt input, failed publication/retry,
cold reopen and returning old writers. For queued work and replay, check exact
identity/order/origin and previously executed effects. Freeze old inputs and
parsers with [released provenance](../../testing/compatibility/README.md).
Historical migrations/defaults do not import changing current model factories.

Useful checks for this foundation:

```sh
pnpm --filter @repo/shared exec vitest run __tests__/compatibility
pnpm --filter @repo/workspace exec vitest run __tests__/migrations
pnpm --filter @repo/product exec vitest run --project unit --project dom __tests__/shared/stores/compatibility/theme.test.ts __tests__/shared/theme.dom.test.ts
pnpm --filter @repo/eslint-config test
```

Folders and a planner do not certify arbitrary historical data. Each new
transition includes its own compatibility evidence in the existing owner suite.
