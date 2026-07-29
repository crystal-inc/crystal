# Product Data Hook Boundaries Design

## Summary

Product features must not create TanStack Query queries or mutations inside UI
components or unrelated editor hooks. Every feature-owned data operation lives
behind a hook in that feature's `queries/` or `mutations/` directory, and shared
workspace metadata operations live in the shared `workspace-catalog` feature.

Product tests live only below `packages/client/product/__tests__`. Tests moved
by this refactor preserve the production ownership path below `src` so their
feature remains visible without nesting `__tests__` directories inside source.

This is a behavior-preserving refactor. It does not add cloud persistence,
change catalog semantics, change mutation retry/network policy, or change UI.

## Goals

- Make query, mutation, and query-key ownership obvious from the filesystem.
- Remove direct TanStack hooks from feature UI and editor UI hooks.
- Reuse `workspace-catalog` for operations consumed by multiple features.
- Keep Figma and web import mutations owned by their respective features.
- Keep the local-first `networkMode: 'always'` and `retry: false` policy
  injected through `WorkspaceCatalogContext`.
- Move every source-colocated product test into the root test tree.
- Add architectural enforcement so both conventions remain true over time.

## Non-goals

- No server, sync protocol, account, entitlement, or cloud implementation.
- No WorkspaceCatalog storage/schema changes.
- No query persistence plugin or offline cache persistence changes.
- No UI redesign and no copy, spacing, or interaction changes.
- No broad reorganization of already-rooted legacy integration/unit tests
  unrelated to the files touched by this work.
- No new query client or second cache.

## Ownership Model

### Shared workspace metadata

`features/workspace-catalog` owns operations that are used by more than one
product feature or represent the shared Workspace/Project/Team metadata model.

```text
features/workspace-catalog/
  application/
    createProject.ts
    createWorkspace.ts
    registerImportedWorkspace.ts
  context/
    WorkspaceCatalogContext.tsx
    WorkspaceCatalogProvider.tsx
  queries/
    queryKeys.ts
    useCurrentTeam.ts
    useDraftWorkspaces.ts
    useProjects.ts
    useRecentWorkspaces.ts
    useWorkspaceCollection.ts
    useWorkspaceSummary.ts
    useWorkspaceCatalogInvalidation.ts
  mutations/
    useCreateProjectMutation.ts
    useCreateWorkspaceMutation.ts
    useMoveWorkspaceMutation.ts
    useRenameWorkspaceMutation.ts
    useTrashWorkspaceMutation.ts
```

The feature root `index.ts` is the public boundary. Consumers do not deep-import
query keys, context internals, or mutation implementations.

`useWorkspaceSummary(workspaceId)` owns the editor's catalog read. Its argument
remains `string | null`; the query is enabled only when
`workspaceId !== null`. It retains the current behavior: resolve the current
Team, search the current user's Recent workspaces, and return `null` for an
unknown deep link without creating metadata. Its key factory is added to
`workspaceCatalogQueryKeys` and contains the current Team ID,
`identity.userId`, and the nullable workspace ID, preventing cache reuse across
Teams or identities. The owned current-Team query is disabled together with the
summary query when the workspace ID is `null`.

Mutation hooks fill shared catalog metadata at one boundary:

- `useCreateProjectMutation()` delegates to `application/createProject`.
- `useCreateWorkspaceMutation()` delegates to `application/createWorkspace`.
- `useRenameWorkspaceMutation()` supplies the current actor and timestamp.
- `useMoveWorkspaceMutation()` supplies the current actor and timestamp.
- `useTrashWorkspaceMutation()` supplies the current actor and timestamp.

The existing aggregate `useWorkspaceMutations` hook is removed. It is unused by
production and creates mutation observers for operations a consumer did not ask
for. Focused hooks make dependencies explicit while preserving the injected
mutation policy.

### Feature-specific imports

Figma import and web import are not generic catalog mutations. Each composes its
own conversion/capture workflow and remains owned by its feature:

```text
features/figma-import/
  mutations/useImportFigFileMutation.ts
  ImportFigButton.tsx

features/web-import/
  mutations/useImportWebPageMutation.ts
  ui/ImportFromWebButton.tsx
```

The mutation hook accepts the stable Workspace location and uses the catalog and
mutation options from `workspace-catalog`. UI components retain ownership of
dialog state, pending handoff disposal, warning acknowledgement, navigation,
and visible errors.

### Technical providers

`shared/api/ApiProvider.tsx` and `shared/api/queryClient.ts` remain allowed to
import TanStack directly because they create/configure the Query client rather
than define feature data operations.

`WorkspaceCatalogProvider` stops importing `useQueryClient` directly. Its
catalog-event invalidation is exposed by
`queries/useWorkspaceCatalogInvalidation.ts`, keeping feature-level TanStack
usage inside the approved directories.

## Consumer Changes

UI and editor hooks consume public feature hooks:

- `editor/core/hooks/useWorkspace.ts` composes
  `useWorkspaceSummary` + `useRenameWorkspaceMutation` and retains only
  display-name fallback and callback adaptation.
- Draft and Project pages consume `useCreateWorkspaceMutation`.
- Project creation consumes `useCreateProjectMutation`.
- Workspace action dialogs/menu consume focused rename, move, and trash hooks.
- Import buttons consume mutation hooks from their owning import features.

No consumer imports `@tanstack/react-query` directly.

## Test Layout

The only product test root is:

```text
packages/client/product/__tests__/
```

The three currently source-colocated suites move without changing their
behavior:

```text
src/features/editor/core/workspace/__tests__/useBootstrapWorkspace.dom.test.tsx
  -> __tests__/features/editor/core/workspace/useBootstrapWorkspace.dom.test.tsx

src/features/plugin-host/core/ports/exportPort.dom.test.tsx
  -> __tests__/features/plugin-host/core/ports/exportPort.dom.test.tsx

src/features/plugin-host/core/uiHost.dom.test.tsx
  -> __tests__/features/plugin-host/core/uiHost.dom.test.tsx
```

Imports in moved tests use `@/` production aliases rather than brittle
test-location-relative paths. Vitest's DOM project no longer includes
`src/**/*.dom.test.tsx`.

Existing behavioral tests remain the primary proof:

- catalog query keys, local/offline mutations, and invalidation;
- catalog workspace-summary lookup and focused mutations;
- editor workspace-name adapter fallback and rename delegation;
- Draft/Project creation and import behavior;
- rename/move/trash interactions;
- Figma/web warning and disposal ownership;
- plugin-host and workspace bootstrap behavior after test relocation.

The existing `useWorkspaceName` suite is split by ownership:

```text
__tests__/features/workspace-catalog/useWorkspaceName.dom.test.tsx
  -> __tests__/features/workspace-catalog/queries/useWorkspaceSummary.dom.test.tsx
  +  __tests__/features/editor/core/hooks/useWorkspace.dom.test.tsx
```

The catalog suite proves nullable-input, Team/identity-discriminated query-key
usage in the real QueryClient, lookup, unknown-ID, and mutation behavior against
a real fake catalog. The editor suite proves only the adapter contract.

Architecture tests add repository contracts:

1. A feature may directly import `@tanstack/react-query` only from its
   `queries/` or `mutations/` subtree.
2. The only direct TanStack exceptions are the exact technical files
   `shared/api/ApiProvider.tsx` and `shared/api/queryClient.ts`.
3. Feature query-key files must live below that feature's `queries/`
   directory. `workspaceCatalogQueryKeys` may be consumed in production only
   inside `workspace-catalog/queries/` and re-exported by its root barrel.
4. Every cross-feature import whose target is `workspace-catalog`,
   `figma-import`, or `web-import` must use that target feature's root
   entrypoint. Only implementation code inside the same target feature may
   import that feature's internal paths.
5. Product source contains no `__tests__` directory and no test files.
6. The five moved/split suites exist at their exact mirrored ownership paths
   and their obsolete source/root paths do not exist.

Every contract fails with source-file provenance. A global migration of older,
already-rooted test groupings is intentionally separate; this refactor neither
creates new legacy paths nor claims they already mirror every source file.

## Alternatives Rejected

### Keep inline hooks and only repair `useWorkspace`

Rejected because the same ownership problem already exists in dashboard and
import UI. It would preserve an inconsistent rule and invite more inline hooks.

### One global `shared/queries` or `shared/mutations`

Rejected because it erases domain ownership. Workspace metadata belongs to the
shared `workspace-catalog` feature; import workflows belong to their import
features.

### Put every operation in `workspace-dashboard`

Rejected because editor workspace naming and import buttons consume the same
capabilities outside dashboard routes.

### Keep aggregate `useWorkspaceMutations`

Rejected because production does not use it and a consumer calling it subscribes
to every mutation. Focused mutation hooks expose smaller, clearer APIs.

### Move only the nested `__tests__` directory

Rejected because two additional `.dom.test.tsx` files also live directly under
`src`. The convention applies to all product tests, not only directories named
`__tests__`.

## Verification

- New architecture tests must be observed RED before production moves and GREEN
  afterward.
- Query-key and mutation hook tests exercise real catalog behavior and injected
  offline policy, not hook mocks.
- Moved suites must be discovered from their new root paths and pass.
- Full dashboard/catalog/editor/import focused DOM suites pass with controlled
  file concurrency.
- Product typecheck and lint pass with no new errors.
- `rg` confirms no disallowed direct TanStack imports and no tests below `src`.
- Web and native composition/type boundaries remain unchanged.
