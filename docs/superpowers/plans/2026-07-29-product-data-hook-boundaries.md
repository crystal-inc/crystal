# Product Data Hook Boundaries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every feature data operation behind an owned query/mutation hook and move all source-colocated product tests into the root test tree without changing runtime behavior.

**Architecture:** Shared Workspace/Project/Team reads and writes belong to the public `workspace-catalog` feature. Figma and web import mutations stay in their owning features. UI components compose those hooks but never import TanStack directly. Static architecture tests enforce direct-import, query-key, public-boundary, and test-location contracts against real production files.

**Tech Stack:** React 19, TypeScript, TanStack Query, Vitest, Testing Library, TypeScript AST, pnpm.

**Design:** `docs/superpowers/specs/2026-07-29-product-data-hook-boundaries-design.md`

**Required skills:** `@test-driven-development`, `@no-use-effect`, `@react-state-management`, `@verification-before-completion`

**Required TDD reference:** `test-driven-development/testing-anti-patterns.md`

---

## Final File Map

```text
packages/client/product/
  __tests__/
    architecture/
      productDataHooks.architecture.test.ts
    features/
      editor/core/hooks/
        useWorkspace.dom.test.tsx
      editor/core/workspace/
        useBootstrapWorkspace.dom.test.tsx
      plugin-host/core/
        uiHost.dom.test.tsx
        ports/exportPort.dom.test.tsx
      workspace-catalog/
        mutations/workspaceMutations.dom.test.tsx
        queries/useWorkspaceSummary.dom.test.tsx
  src/
    features/
      figma-import/
        mutations/useImportFigFileMutation.ts
      web-import/
        mutations/useImportWebPageMutation.ts
      workspace-catalog/
        mutations/
          useCreateProjectMutation.ts
          useCreateWorkspaceMutation.ts
          useMoveWorkspaceMutation.ts
          useRenameWorkspaceMutation.ts
          useTrashWorkspaceMutation.ts
        queries/
          queryKeys.ts
          useWorkspaceCatalogInvalidation.ts
          useWorkspaceSummary.ts
```

Existing query files, application services, UI files, and feature barrels remain
in place unless explicitly listed below.

### Task 1: Enforce the Root Product Test Tree

**Files:**
- Create: `packages/client/product/__tests__/architecture/productDataHooks.architecture.test.ts`
- Move: `packages/client/product/src/features/editor/core/workspace/__tests__/useBootstrapWorkspace.dom.test.tsx`
- To: `packages/client/product/__tests__/features/editor/core/workspace/useBootstrapWorkspace.dom.test.tsx`
- Move: `packages/client/product/src/features/plugin-host/core/ports/exportPort.dom.test.tsx`
- To: `packages/client/product/__tests__/features/plugin-host/core/ports/exportPort.dom.test.tsx`
- Move: `packages/client/product/src/features/plugin-host/core/uiHost.dom.test.tsx`
- To: `packages/client/product/__tests__/features/plugin-host/core/uiHost.dom.test.tsx`
- Modify: `packages/client/product/vitest.config.ts`

- [ ] **Step 1: Write the failing source-test-location contract**

Create a unit architecture suite that recursively scans
`packages/client/product/src` and reports:

```ts
interface SourceTestViolation {
  readonly sourceFile: string;
  readonly reason: 'test-file' | 'test-directory';
}

function sourceTestViolations(sourceRoot: string): readonly SourceTestViolation[] {
  // Walk real directories. Report every path segment named `__tests__` and
  // every `*.test.{ts,tsx}` / `*.dom.test.tsx` file below sourceRoot.
}
```

The production assertion must include relative file provenance and must also
assert that the DOM Vitest include is exactly rooted under `__tests__`, with no
`src/**/*.dom.test.tsx` fallback.

- [ ] **Step 2: Run the architecture test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
```

Expected: FAIL listing the three current source-colocated suites and the source
DOM include. The test must fail for those real paths, not for a synthetic mock.

- [ ] **Step 3: Move the suites and repair imports**

Use `apply_patch` moves. Preserve every test body.

The editor bootstrap suite must import production collaborators through aliases:

```ts
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import {
  getCurrentDoc,
  setCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
```

Update all its `vi.mock()` paths to the equivalent `@/features/editor/...`
paths. Update plugin-host suites similarly:

```ts
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';
import type { PluginBridge } from '@/features/plugin-host/core/bridge';
import { createUiHost } from '@/features/plugin-host/core/uiHost';
import { usePluginHostStore } from '@/features/plugin-host/core/pluginHostStore';
```

Remove `src/**/*.dom.test.tsx` from the DOM project include in
`vitest.config.ts`.

- [ ] **Step 4: Verify GREEN and test discovery**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/editor/core/workspace/useBootstrapWorkspace.dom.test.tsx \
  __tests__/features/plugin-host/core/ports/exportPort.dom.test.tsx \
  __tests__/features/plugin-host/core/uiHost.dom.test.tsx --maxWorkers=1
corepack pnpm --filter @repo/product check-types
```

Expected: architecture GREEN; all moved suites collected and GREEN; old source
paths absent; no type errors.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product
git commit -m "test(product): centralize source-colocated suites"
```

### Task 2: Extract the Workspace Summary Query

**Files:**
- Modify: `packages/client/product/__tests__/architecture/productDataHooks.architecture.test.ts`
- Create: `packages/client/product/__tests__/features/workspace-catalog/queries/useWorkspaceSummary.dom.test.tsx`
- Move/split: `packages/client/product/__tests__/features/workspace-catalog/useWorkspaceName.dom.test.tsx`
- To: `packages/client/product/__tests__/features/editor/core/hooks/useWorkspace.dom.test.tsx`
- Modify: `packages/client/product/src/features/workspace-catalog/queries/queryKeys.ts`
- Create: `packages/client/product/src/features/workspace-catalog/queries/useWorkspaceSummary.ts`
- Modify: `packages/client/product/src/features/workspace-catalog/index.ts`
- Modify: `packages/client/product/src/features/editor/core/hooks/useWorkspace.ts`

- [ ] **Step 1: Write failing catalog-query and editor-adapter tests**

The catalog query suite must render the public hook inside a real
`WorkspaceCatalogContext` and `QueryClientProvider`. Cover:

```ts
it('uses a Team, identity, and workspace-discriminated key in QueryClient');
it('does not query when workspace id is null');
it('finds a known workspace in the current user Recent collection');
it('returns null without creating metadata for an unknown id');
```

Use query-cache inspection for the key assertion:

```ts
expect(
  queryClient.getQueryState(
    workspaceCatalogQueryKeys.workspaceSummary(
      fakeTeamId,
      fakeUserId,
      workspaceId,
    ),
  ),
).toBeDefined();
```

The editor suite retains the adapter assertions:

```ts
it('shows the catalog name and delegates rename');
it('falls back to Untitled for null or unknown metadata');
```

Do not mock the new catalog hooks. Exercise them through the fake catalog so the
tests prove the real query and mutation boundary.

Extend the architecture suite to reject:

- `useQuery` and `workspaceCatalogQueryKeys` ownership in
  `features/editor/core/hooks/useWorkspace.ts` while allowing its existing
  inline rename mutation until Task 3;
- `workspaceCatalogQueryKeys` consumption outside
  `features/workspace-catalog/queries/` (the root barrel re-export is allowed);
  keep one exact transitional key-consumer allowlist for
  `features/workspace-catalog/context/WorkspaceCatalogProvider.tsx` until
  Task 6 moves invalidation behind the queries boundary;
- a workspace-catalog query-key file outside `queries/`.

- [ ] **Step 2: Run and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-catalog/queries/useWorkspaceSummary.dom.test.tsx \
  __tests__/features/editor/core/hooks/useWorkspace.dom.test.tsx --maxWorkers=1
```

Expected: architecture reports the editor's inline query/key ownership; the
behavior suite fails because the public query hook/key factory does not exist.

- [ ] **Step 3: Implement the query and thin editor adapter**

Add the key:

```ts
workspaceSummary: (
  teamId: TeamId | null,
  userId: UserId,
  workspaceId: WorkspaceId | null,
) =>
  [
    ...workspaceCatalogQueryKeys.all,
    'workspace-summary',
    teamId,
    userId,
    workspaceId,
  ] as const,
```

Implement:

```ts
export function useWorkspaceSummary(workspaceId: string | null) {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();
  const id = workspaceId as WorkspaceId | null;
  const currentTeam = useCurrentTeam({ enabled: id !== null });
  const teamId = currentTeam.data?.id ?? null;

  return useQuery({
    queryKey: workspaceCatalogQueryKeys.workspaceSummary(
      teamId,
      identity.userId,
      id,
    ),
    queryFn: async () => {
      if (!id || !teamId) return null;
      const recent = await catalog.listWorkspaces({
        kind: 'recent',
        teamId,
        userId: identity.userId,
      });
      return recent.find((entry) => entry.id === id) ?? null;
    },
    ...queryOptions,
    enabled: id !== null && teamId !== null,
  });
}
```

Export it from the workspace-catalog root. Refactor `useWorkspaceName` to
consume `useWorkspaceSummary`. Keep its existing inline rename mutation
temporarily; Task 3 adds the focused rename hook and removes the final editor
TanStack import.

- [ ] **Step 4: Verify GREEN**

Run the two suites, architecture test, existing catalog query suite, and product
typecheck. The Task 2 ownership contract must be GREEN even though Task 3's
stricter no-TanStack-in-editor contract does not exist yet.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product
git commit -m "refactor(product): own workspace summary query"
```

### Task 3: Replace the Aggregate Catalog Mutation Hook

**Files:**
- Delete: `packages/client/product/src/features/workspace-catalog/mutations/useWorkspaceMutations.ts`
- Create:
  - `packages/client/product/src/features/workspace-catalog/mutations/useCreateProjectMutation.ts`
  - `packages/client/product/src/features/workspace-catalog/mutations/useCreateWorkspaceMutation.ts`
  - `packages/client/product/src/features/workspace-catalog/mutations/useMoveWorkspaceMutation.ts`
  - `packages/client/product/src/features/workspace-catalog/mutations/useRenameWorkspaceMutation.ts`
  - `packages/client/product/src/features/workspace-catalog/mutations/useTrashWorkspaceMutation.ts`
- Create: `packages/client/product/__tests__/features/workspace-catalog/mutations/workspaceMutations.dom.test.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-catalog/queries.dom.test.tsx`
- Modify: `packages/client/product/src/features/workspace-catalog/index.ts`
- Modify: `packages/client/product/src/features/editor/core/hooks/useWorkspace.ts`

- [ ] **Step 1: Write failing focused-mutation tests**

Use the real fake catalog/context. Cover:

- create Project delegates to `application/createProject`, trims the name, and
  returns the canonical `ProjectId`;
- create Workspace delegates to `application/createWorkspace` with the exact
  Draft/Project location;
- rename and move add the current `actorId` and a timestamp;
- trash passes the exact ID, current actor, and timestamp;
- all mutations retain injected `networkMode: 'always'` and no retry.

Update the existing offline/refetch test to use one focused mutation hook rather
than `useWorkspaceMutations`. Keep its behavioral assertion: a successful
catalog event refetches every active catalog read once; a failed mutation emits
nothing and preserves cached reads. Use the focused rename mutation in this
event-count test so the mutation itself does not perform an additional Team read
that would obscure the subscription/refetch assertion.

Extend the architecture suite to reject the aggregate hook, direct TanStack
imports in `workspace-catalog` outside `mutations/` or `queries/`, and the final
direct TanStack import in the editor `useWorkspace` adapter. Import and dashboard
features are added to the contract in Tasks 4–5. Introduce one exact
transitional allowlist entry for
`features/workspace-catalog/context/WorkspaceCatalogProvider.tsx`; carry it
through Task 5 and remove it before Task 6's RED check.

Add the target-relative public-boundary rule for `workspace-catalog`: any source
outside that feature must import `@/features/workspace-catalog`, never
`@/features/workspace-catalog/<internal>`. Same-feature relative/internal imports
remain allowed. Add a synthetic classifier test whose cross-feature deep import
fails with source and target provenance so the new rule has an observed RED even
if current production already uses the root barrel.

- [ ] **Step 2: Verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-catalog/mutations/workspaceMutations.dom.test.tsx \
  __tests__/features/workspace-catalog/queries.dom.test.tsx \
  __tests__/features/editor/core/hooks/useWorkspace.dom.test.tsx --maxWorkers=1
```

Expected: missing focused exports / remaining aggregate hook.

- [ ] **Step 3: Implement minimal focused hooks**

Representative rename hook:

```ts
interface RenameWorkspaceVariables {
  id: WorkspaceId;
  name: string;
}

export function useRenameWorkspaceMutation() {
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: ({ id, name }: RenameWorkspaceVariables) =>
      catalog.renameWorkspace({
        id,
        name,
        actorId: identity.userId,
        at: Date.now(),
      }),
    ...mutationOptions,
  });
}
```

Use the same focused shape for move/trash. Create hooks delegate to the existing
application functions so ID generation, canonical return values, validation,
and location behavior remain centralized.

Remove the aggregate export and file. Update the editor adapter to call:

```ts
renameWorkspace.mutate({ id, name: next });
```

Do not introduce `useEffect`; no lifecycle is needed.

- [ ] **Step 4: Verify GREEN**

Run focused mutation/query/editor tests, Draft/Project/action DOM suites,
architecture, and product typecheck.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product
git commit -m "refactor(product): own workspace catalog data hooks"
```

### Task 4: Extract Feature-owned Import Mutations

**Files:**
- Create: `packages/client/product/src/features/figma-import/mutations/useImportFigFileMutation.ts`
- Modify: `packages/client/product/src/features/figma-import/ImportFigButton.tsx`
- Modify: `packages/client/product/src/features/figma-import/index.ts`
- Create: `packages/client/product/src/features/web-import/mutations/useImportWebPageMutation.ts`
- Modify: `packages/client/product/src/features/web-import/ui/ImportFromWebButton.tsx`
- Modify: `packages/client/product/src/features/web-import/index.ts`
- Modify: `packages/client/product/__tests__/architecture/productDataHooks.architecture.test.ts`

- [ ] **Step 1: Add failing import-feature architecture assertions**

For both features, assert:

- direct TanStack imports exist only below `mutations/` or `queries/`;
- cross-feature consumers use the target root barrel;
- same-feature internal imports remain allowed.

Use the TypeScript AST, not regex over comments.

- [ ] **Step 2: Verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
```

Expected violations:

- `figma-import/ImportFigButton.tsx`;
- `web-import/ui/ImportFromWebButton.tsx`.

- [ ] **Step 3: Implement feature mutation hooks**

Figma:

```ts
export function useImportFigFileMutation(location?: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (file: File) => importFigFile(file, { catalog, location }),
    ...mutationOptions,
  });
}
```

Web:

```ts
export function useImportWebPageMutation(location?: WorkspaceLocation) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  return useMutation({
    mutationFn: (target: string) =>
      importWebPage(target, { catalog, location }),
    ...mutationOptions,
  });
}
```

Buttons retain all pending-result ownership, generation guards, disposal,
warning, navigation, and error presentation. They only replace inline mutation
construction with the owned hook.

- [ ] **Step 4: Verify behavior and GREEN architecture**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/figma-import \
  __tests__/features/web-import \
  __tests__/features/workspace-dashboard/drafts/DraftsActions.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectPage.dom.test.tsx \
  --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
corepack pnpm --filter @repo/product check-types
```

- [ ] **Step 5: Commit**

```bash
git add packages/client/product
git commit -m "refactor(product): own import mutations by feature"
```

### Task 5: Consume Catalog Mutations from Dashboard UI

**Files:**
- Modify:
  - `packages/client/product/src/features/workspace-dashboard/drafts/DraftsPage.tsx`
  - `packages/client/product/src/features/workspace-dashboard/projects/CreateProjectDialog.tsx`
  - `packages/client/product/src/features/workspace-dashboard/projects/ProjectPage.tsx`
  - `packages/client/product/src/features/workspace-dashboard/workspace-actions/MoveWorkspaceDialog.tsx`
  - `packages/client/product/src/features/workspace-dashboard/workspace-actions/RenameWorkspaceDialog.tsx`
  - `packages/client/product/src/features/workspace-dashboard/workspace-actions/WorkspaceActionsMenu.tsx`
  - `packages/client/product/__tests__/architecture/productDataHooks.architecture.test.ts`

- [ ] **Step 1: Add failing dashboard data-hook ownership assertion**

Extend the architecture test to scan all feature production files. Direct
TanStack imports are allowed only when a path contains `/queries/` or
`/mutations/`. Assert exact technical exceptions:

```ts
const TANSTACK_TECHNICAL_EXCEPTIONS = [
  'shared/api/ApiProvider.tsx',
  'shared/api/queryClient.ts',
] as const;
```

Keep the explicit transitional violation introduced in Task 3 allowlisted until
Task 6:
`features/workspace-catalog/context/WorkspaceCatalogProvider.tsx`. The
allowlist entry must be exact and is removed before Task 6 implementation.

Every violation includes the source path and imported module.

- [ ] **Step 2: Verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
```

Expected: the six dashboard UI files are reported; the single exact provider
transition is ignored until Task 6.

- [ ] **Step 3: Replace inline construction with public catalog hooks**

Mappings:

```text
DraftsPage / ProjectPage       -> useCreateWorkspaceMutation(location)
CreateProjectDialog            -> useCreateProjectMutation()
RenameWorkspaceDialog          -> useRenameWorkspaceMutation()
MoveWorkspaceDialog            -> useMoveWorkspaceMutation()
WorkspaceActionsMenu           -> useTrashWorkspaceMutation()
```

Keep current UI variables and handler semantics. Only adapt mutation variables:

```ts
moveMutation.mutateAsync({ id: workspace.id, location: selected.location });
renameMutation.mutateAsync({ id: workspace.id, name: trimmedName });
trashMutation.mutateAsync(workspace.id);
```

- [ ] **Step 4: Verify GREEN and behavior**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts \
  __tests__/features/workspace-dashboard/architecture
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard \
  __tests__/features/workspace-catalog --maxWorkers=1
corepack pnpm --filter @repo/product check-types
```

- [ ] **Step 5: Commit**

```bash
git add packages/client/product
git commit -m "refactor(product): consume owned workspace mutations"
```

### Task 6: Hide Catalog Invalidation Behind the Queries Boundary

**Files:**
- Create: `packages/client/product/src/features/workspace-catalog/queries/useWorkspaceCatalogInvalidation.ts`
- Modify: `packages/client/product/src/features/workspace-catalog/context/WorkspaceCatalogProvider.tsx`
- Modify: `packages/client/product/__tests__/architecture/productDataHooks.architecture.test.ts`

- [ ] **Step 1: Add the failing final TanStack-location assertion**

Remove the exact transitional provider allowlist from the architecture test.
The complete source scan must now report only `WorkspaceCatalogProvider.tsx`
outside approved paths. Assert that query-key imports are confined to
`workspace-catalog/queries` plus the exact root re-export.

- [ ] **Step 2: Verify RED**

Run the architecture suite and confirm the provider is the only remaining
feature violation.

- [ ] **Step 3: Extract invalidation callback**

Implement:

```ts
export function useWorkspaceCatalogInvalidation() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      }),
    [queryClient],
  );
}
```

The provider keeps subscription lifecycle ownership:

```ts
const invalidateWorkspaceCatalog = useWorkspaceCatalogInvalidation();
useMountEffect(() => catalog.subscribe(invalidateWorkspaceCatalog));
```

Do not move the subscription into a query hook and do not introduce direct
`useEffect`.

- [ ] **Step 4: Verify provider behavior**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-catalog/WorkspaceCatalogProvider.dom.test.tsx \
  __tests__/features/workspace-catalog/queries.dom.test.tsx --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts
corepack pnpm --filter @repo/product check-types
```

- [ ] **Step 5: Commit**

```bash
git add packages/client/product
git commit -m "refactor(product): isolate catalog query integration"
```

### Task 7: Full Verification and PR Update

**Files:**
- Modify only if formatting changes:
  `packages/client/product`
- Modify:
  `docs/superpowers/plans/2026-07-29-workspace-dashboard-feature-slices.md`

- [ ] **Step 1: Format touched files**

```bash
corepack pnpm exec prettier --write \
  packages/client/product/src/features/workspace-catalog \
  packages/client/product/src/features/figma-import \
  packages/client/product/src/features/web-import \
  packages/client/product/src/features/workspace-dashboard \
  packages/client/product/src/features/editor/core/hooks/useWorkspace.ts \
  packages/client/product/__tests__/architecture/productDataHooks.architecture.test.ts \
  packages/client/product/__tests__/features/editor/core \
  packages/client/product/__tests__/features/plugin-host/core \
  packages/client/product/__tests__/features/workspace-catalog
```

- [ ] **Step 2: Run structural proofs**

```bash
rg -n "from ['\"]@tanstack/react-query['\"]" packages/client/product/src
find packages/client/product/src -type d -name __tests__ -print
find packages/client/product/src -type f \
  \( -name "*.test.ts" -o -name "*.test.tsx" \) -print
```

Expected: TanStack matches only approved `queries/`, `mutations/`, and the two
exact `shared/api` files; both source-test searches return nothing.

- [ ] **Step 3: Run complete focused product verification**

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture \
  __tests__/features/workspace-dashboard/architecture \
  __tests__/features/workspace-catalog
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard \
  __tests__/features/workspace-catalog \
  __tests__/features/figma-import \
  __tests__/features/web-import \
  __tests__/features/editor/core/hooks \
  __tests__/features/editor/core/workspace \
  __tests__/features/plugin-host/core \
  --maxWorkers=1
corepack pnpm --filter @repo/product check-types
corepack pnpm --filter @repo/product lint
```

Expected: zero failures/type errors/lint errors; existing unrelated warnings may
remain unchanged.

- [ ] **Step 4: Run platform/app boundaries**

```bash
corepack pnpm lint:platform-boundaries
corepack pnpm --filter @repo/product test:production-bundles
corepack pnpm --filter web test
corepack pnpm --filter web check-types
corepack pnpm --filter native check-types:macos
corepack pnpm --filter web build
```

If `tsx` IPC is blocked in the sandbox, rerun the two `tsx` commands with
approved escalation. Do not install dependencies or change the lockfile.

- [ ] **Step 5: Correct the prior plan's completion record**

Mark completed checkboxes in
`2026-07-29-workspace-dashboard-feature-slices.md` and add
`workspace-collection/collectionPageTestUtils.tsx` to its final test map. This
addresses the final review's documentation-only finding.

- [ ] **Step 6: Run final VCS checks**

```bash
git status --short
git diff --check origin/main...HEAD
git diff --stat
```

Expected: no generated store/build artifacts or lockfile changes.

- [ ] **Step 7: Request final spec and quality reviews**

Review against this design/plan. Require explicit confirmation of:

- direct TanStack location and target-relative public feature boundaries;
- Team/identity/null query-key semantics and real QueryClient usage;
- mutation policy and catalog-event invalidation behavior;
- no source-colocated tests;
- unchanged dashboard/editor/import UI behavior.

- [ ] **Step 8: Commit and push the accepted result**

```bash
git add packages/client/product docs/superpowers
git commit -m "chore(product): finalize data hook boundaries"
git push origin codex/workspace-dashboard-plan
```

Update the existing draft PR description only if the final public architecture
differs from its current final-state description.
