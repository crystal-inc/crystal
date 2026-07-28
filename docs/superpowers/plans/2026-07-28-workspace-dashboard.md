# Workspace Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the standalone Workspace picker with a local-first Agent/Recent/Drafts/Projects dashboard while extracting a reusable application shell and preserving the editor's current behavior.

**Architecture:** Move generic panel and shell composition into product `shared`, then build explicit dashboard and editor compositions from those primitives. Replace the editor-owned WorkspaceIndex with a catalog domain and local Y.Doc/IndexedDB adapter consumed through an injected port and TanStack Query; UI never imports persistence directly.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind 4, TanStack Query, Yjs, y-indexeddb, Vitest, Testing Library, fast-check, Motion (existing dependency only).

---

## Required Implementation Skills

- Use `@test-driven-development` for every task.
- Use `@vercel-composition-patterns` for Panel, AppShell, CollectionPage, and their providers.
- Use `@no-use-effect` for React integration; prefer existing `useMountEffect`, event handlers, external-store subscriptions, and derived render state.
- Use `@property-based-testing` for catalog ordering, serialization, and location-transition invariants.
- Use `@verification-before-completion` before claiming the branch is complete.
- Do not use the deferred Project-card animation as a reason to add a carousel package.

## Test Quality Gate

DOM tests must protect user-visible behavior or an intentional public component contract; they must not mirror implementation merely to make the suite green. Follow the official Testing Library principles:

- Prefer accessible queries such as `getByRole` with an accessible name.
- Use `userEvent.setup()` for real user interactions; reserve `fireEvent` for low-level interactions such as resize/pointer mechanics that `user-event` cannot express.
- Assert outcomes a user can perceive or a consumer can rely on. Do not assert private state, reducer internals, child-component mocks, exact component trees, or wholesale class strings copied from the implementation.
- CSS/geometry assertions are valid only when geometry itself is the product contract.
- A behavior-preserving refactor should leave behavioral assertions unchanged apart from imports or an intentionally changed public API.
- Every RED run must fail for the missing behavior being introduced, not because of a broken test fixture or typo.

References: [Testing Library introduction](https://testing-library.com/docs/), [query priority](https://testing-library.com/docs/queries/about/), [user-event introduction](https://testing-library.com/docs/user-event/intro/).

## Locked File Structure

### Shared shell and panels

```text
packages/client/product/src/shared/panel/
  context/PanelContext.ts
  components/{Provider,Root,Header,Body,Tabs,Tab,ResizeHandle,Stack}.tsx
  hooks/{usePanelController,usePanelResize,usePanelResizeDrag}.ts
  index.ts

packages/client/product/src/shared/app-shell/
  context/AppShellContext.ts
  components/{Provider,Frame,LeftPanel,TopBar,Main,RightTrack,RightOverlay,RightControls}.tsx
  controls/{PanelToggle,TitlebarControls}.tsx
  storage/{appShellStorage,keys}.ts
  metrics.ts
  index.ts
```

`Panel.Provider` is a pure context provider receiving `{state, actions, meta}`. `usePanelController` owns reducer, clamping, optional persistence, and debounced width writes.

### Catalog

```text
packages/workspace/src/catalog/
  types.ts
  WorkspaceCatalog.ts
  LocalWorkspaceCatalog.ts
  catalogCodec.ts
  catalogKeys.ts
  index.ts

packages/client/product/src/createLocalProductServices.ts
packages/client/product/src/features/workspace-catalog/
  application/{createProject,createWorkspace,registerImportedWorkspace}.ts
  context/{WorkspaceCatalogContext,WorkspaceCatalogProvider}.tsx
  queries/{queryKeys,useCurrentTeam,useProjects,useWorkspaceCollection}.ts
  mutations/useWorkspaceMutations.ts
  index.ts
```

### Dashboard

```text
packages/client/product/src/features/workspace-dashboard/
  shell/{WorkspaceAppShell,WorkspaceSidebar,WorkspaceTopBar}.tsx
  ai-history/AiHistoryPanel.tsx
  agent/AgentPage.tsx
  collections/{CollectionPage,WorkspaceGrid,WorkspaceCard,ProjectGrid,ProjectCard}.tsx
  collections/{CollectionLoading,CollectionError,CollectionEmpty}.tsx
  dialogs/{CreateProjectDialog,RenameWorkspaceDialog,MoveWorkspaceDialog}.tsx
  actions/WorkspaceActionsMenu.tsx
  pages/{RecentPage,DraftsPage,ProjectsPage,ProjectPage}.tsx
  index.ts
```

## Task 1: Move Panel to Shared and Inject Its State

**Files:**
- Move: `packages/client/product/src/features/editor/ui/panel/**`
- Create: `packages/client/product/src/shared/panel/hooks/usePanelController.ts`
- Modify: `packages/client/product/src/shared/panel/components/Provider.tsx`
- Modify: `packages/client/product/src/shared/panel/context/PanelContext.ts`
- Modify: `packages/client/product/src/shared/panel/index.ts`
- Move tests: `packages/client/product/__tests__/editor/ui/panel/*.dom.test.tsx`
- Test: `packages/client/product/__tests__/shared/panel/Provider.dom.test.tsx`
- Test: `packages/client/product/__tests__/shared/panel/Root.dom.test.tsx`
- Test: `packages/client/product/__tests__/shared/panel/ResizeHandle.dom.test.tsx`
- Test: `packages/client/product/__tests__/shared/panel/Stack.dom.test.tsx`

- [x] **Step 1: Move the existing Panel tests to the shared test namespace and update imports only**

Use `@/shared/panel`. Do not change assertions yet.

- [x] **Step 2: Add a failing provider-injection test**

```tsx
const value: PanelContextValue = {
  state: {
    collapsed: false,
    width: 264,
    side: 'right',
    offset: 12,
    topOffset: 84,
    ownGlass: false,
  },
  actions: { toggle, resize },
  meta: {},
};

render(
  <Panel.Provider state={value.state} actions={value.actions} meta={value.meta}>
    <Panel.Root>History</Panel.Root>
  </Panel.Provider>,
);
```

Assert Root uses the injected geometry and the header/toggle calls the injected action.

- [x] **Step 3: Run the focused tests and verify failure**

Run:

```bash
pnpm --filter @repo/product test -- --project dom __tests__/shared/panel
```

Expected: FAIL because `@/shared/panel` and the injected Provider API do not exist.

- [x] **Step 4: Move the Panel files and make Provider context-only**

Provider signature:

```ts
interface PanelProviderProps extends PanelContextValue {
  children: ReactNode;
}
```

It must not import `editorStorage`.

- [x] **Step 5: Extract the current reducer and persistence behavior to `usePanelController`**

```ts
interface PanelPersistence {
  storage: {
    get<T>(key: string, fallback: T): T;
    set<T>(key: string, value: T): void;
  };
  widthKey?: string;
  collapsedKey?: string;
}

function usePanelController(options: {
  side: 'left' | 'right';
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
  offset?: number;
  topOffset?: number;
  ownGlass?: boolean;
  persistence?: PanelPersistence;
}): PanelContextValue;
```

Preserve eager collapse writes, debounced width writes, clamping, and remount behavior.

- [x] **Step 6: Update all product and test imports from editor Panel to shared Panel**

Run:

```bash
rg -n "@/features/editor/ui/panel" packages/client/product
```

Expected after edits: no matches.

- [x] **Step 7: Run Panel tests and product typecheck**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/shared/panel
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add packages/client/product/src/shared/panel packages/client/product/src packages/client/product/__tests__
git commit -m "refactor(product): move panel primitives to shared"
```

## Task 2: Build the Compound AppShell

**Files:**
- Create: `packages/client/product/src/shared/app-shell/context/AppShellContext.ts`
- Create: `packages/client/product/src/shared/app-shell/components/Provider.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/Frame.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/LeftPanel.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/TopBar.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/Main.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/RightTrack.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/RightOverlay.tsx`
- Create: `packages/client/product/src/shared/app-shell/components/RightControls.tsx`
- Create: `packages/client/product/src/shared/app-shell/controls/PanelToggle.tsx`
- Create: `packages/client/product/src/shared/app-shell/controls/TitlebarControls.tsx`
- Create: `packages/client/product/src/shared/app-shell/storage/appShellStorage.ts`
- Create: `packages/client/product/src/shared/app-shell/storage/keys.ts`
- Create: `packages/client/product/src/shared/app-shell/metrics.ts`
- Create: `packages/client/product/src/shared/app-shell/index.ts`
- Test: `packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx`
- Test: `packages/client/product/__tests__/shared/app-shell/metrics.test.ts`

- [x] **Step 1: Write failing geometry and composition tests**

Cover:

- RightTrack consumes width when expanded and consumes zero when collapsed.
- Main remains `min-width: 0` and fills the remaining grid track.
- RightOverlay is positioned over content and does not create a grid track.
- PanelToggle calls `actions.toggleRight`.
- TitlebarControls calls `toggleLeft`, host `back`, and host `forward`.
- Base metrics equal the existing editor metrics.

- [x] **Step 2: Run tests and verify failure**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/shared/app-shell
```

Expected: FAIL because AppShell does not exist.

- [x] **Step 3: Define the injected context**

```ts
interface AppShellContextValue {
  state: {
    leftCollapsed: boolean;
    rightCollapsed: boolean;
  };
  actions: {
    toggleLeft(): void;
    toggleRight(): void;
  };
  meta: {};
}
```

Provider only provides the value. Controllers/compositions own persistence.

- [x] **Step 4: Implement explicit structural components**

Do not add `overlay`, `pushContent`, `editor`, or `showZoom` booleans. `RightTrack` and `RightOverlay` are separate components. All content enters through `children`.

- [x] **Step 5: Add dashboard-scoped persistence**

Keys:

```ts
export const APP_SHELL_STORAGE_KEYS = {
  workspaceLeftCollapsed: 'workspace:left:collapsed',
  workspaceRightCollapsed: 'workspace:right:collapsed',
  workspaceRightWidth: 'workspace:right:width',
} as const;
```

Use prefix `app-shell:`. Do not reuse editor collapse keys.

- [x] **Step 6: Run focused tests and typecheck**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/shared/app-shell
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add packages/client/product/src/shared/app-shell packages/client/product/__tests__/shared/app-shell
git commit -m "feat(product): add compound application shell"
```

## Task 3: Recompose the Editor on Shared Panel/AppShell Without Geometry Changes

**Files:**
- Modify: `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/Inspector.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/InspectorControls.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/shell/TitlebarControls.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/shell/PanelsCollapsedProvider.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/shell/metrics.ts`
- Modify: `packages/client/product/src/features/editor/core/storage/editorStorage.ts`
- Test: `packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx`
- Test: `packages/client/product/__tests__/editor/templates/primary/CanvasShellFrame.dom.test.tsx`
- Test: `packages/client/product/__tests__/editor/templates/primary/InspectorControls.dom.test.tsx`
- Test: `packages/client/product/__tests__/editor/templates/primary/TitlebarControls.dom.test.tsx`

- [x] **Step 1: Add a failing editor-shell regression test**

Assert:

- full-window `Editor.Canvas` remains outside `Editor.Content`,
- `Editor.Content` remains pointer-events-none,
- panels remain pointer-events-auto,
- right inspector uses overlay composition,
- zoom and inspector toggle remain present,
- editor collapse uses editor keys, not dashboard keys.

- [x] **Step 2: Run editor shell tests and capture the baseline**

```bash
pnpm --filter @repo/product test -- --project dom \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/editor/templates/primary/CanvasShellFrame.dom.test.tsx \
  __tests__/editor/templates/primary/InspectorControls.dom.test.tsx \
  __tests__/editor/templates/primary/TitlebarControls.dom.test.tsx
```

Expected: new regression test FAIL; existing tests PASS.

- [x] **Step 3: Create editor panel controllers in `PrimaryEditorBody`**

Use `usePanelController` with `editorStorage` and existing editor keys. Keep controller hooks mounted even when visual panels are conditionally absent.

- [x] **Step 4: Compose the editor with AppShell primitives**

Keep these exact invariants:

```tsx
<div className='absolute inset-0 z-0'>
  <Editor.Canvas />
</div>
```

CanvasShellFrame still reports the visible rect. Do not put Canvas back inside Main/Content.

- [x] **Step 5: Compose RightControls explicitly**

```tsx
<AppShell.RightControls>
  <EditorZoomControl />
  <AppShell.PanelToggle side='right' />
</AppShell.RightControls>
```

Do not make zoom part of shared default controls.

- [x] **Step 6: Run editor regression tests**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/editor/templates/primary
pnpm --filter @repo/product test -- --project dom __tests__/shared
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add packages/client/product/src/features/editor packages/client/product/__tests__/editor
git commit -m "refactor(editor): compose editor from shared app shell"
```

## Task 4: Define the WorkspaceCatalog Domain and Contract Suite

**Files:**
- Create: `packages/workspace/src/catalog/types.ts`
- Create: `packages/workspace/src/catalog/WorkspaceCatalog.ts`
- Create: `packages/workspace/src/catalog/catalogCodec.ts`
- Create: `packages/workspace/src/catalog/catalogKeys.ts`
- Create: `packages/workspace/src/catalog/index.ts`
- Modify: `packages/workspace/src/index.ts`
- Test: `packages/workspace/__tests__/catalog/WorkspaceCatalog.types.test.ts`
- Test: `packages/workspace/__tests__/catalog/WorkspaceCatalog.contract.ts`
- Test: `packages/workspace/__tests__/catalog/WorkspaceCatalog.invariants.test.ts`
- Test: `packages/workspace/__tests__/catalog/WorkspaceCatalog.serialization.invariants.test.ts`

- [x] **Step 1: Write compile-time type tests**

Define branded:

```ts
type TeamId = string & { readonly __brand: 'TeamId' };
type ProjectId = string & { readonly __brand: 'ProjectId' };
type WorkspaceId = string & { readonly __brand: 'WorkspaceId' };
```

Define the approved Team, Project, Workspace, WorkspaceLocation, WorkspaceVisit, WorkspaceSummary, and discriminated WorkspaceQuery types.

- [x] **Step 2: Write the adapter contract suite**

The reusable suite must verify:

- persistent local identity,
- stored Team name is `Default`,
- project create/list,
- Draft ownership,
- Project placement validation,
- rename,
- Draft ↔ Project move,
- trash filtering,
- visit upsert by `(userId, workspaceId)`,
- Recent order by descending visit time,
- subscriber notification.

- [x] **Step 3: Write property tests for location transitions, ordering, and serialization**

Use fast-check arrays of Workspaces, Projects, and visits. Assert no move can produce a cross-Team Project placement and Recent is strictly ordered by visit time with deterministic tie-breaking by `sortKey`. Define a pure catalog codec contract and property-test that valid Team, Project, Workspace, location, and visit records survive encode/decode round trips without losing branded IDs, discriminants, timestamps, nullable fields, or ordering keys.

- [x] **Step 4: Run and verify failure**

```bash
pnpm --filter @repo/workspace test -- __tests__/catalog
pnpm --filter @repo/workspace check-types
```

Expected: FAIL because catalog types and implementation do not exist.

- [x] **Step 5: Implement only types, pure codec, port, query union, and test contract helper**

Port methods:

```ts
interface WorkspaceCatalog {
  getLocalIdentity(): Promise<LocalIdentity>;
  getCurrentTeam(): Promise<Team>;
  listProjects(teamId: TeamId): Promise<readonly Project[]>;
  listWorkspaces(query: WorkspaceQuery): Promise<readonly WorkspaceSummary[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  createWorkspace(input: CreateWorkspaceInput): Promise<Workspace>;
  renameWorkspace(id: WorkspaceId, name: string, actorId: UserId): Promise<void>;
  moveWorkspace(id: WorkspaceId, location: WorkspaceLocation, actorId: UserId): Promise<void>;
  trashWorkspace(id: WorkspaceId, actorId: UserId, at: number): Promise<void>;
  recordVisit(workspaceId: WorkspaceId, userId: UserId, at: number): Promise<void>;
  subscribe(listener: () => void): () => void;
  destroy(): Promise<void>;
}
```

Require IDs in create inputs; generation belongs to application use cases.

- [x] **Step 6: Run typecheck**

```bash
pnpm --filter @repo/workspace check-types
```

Expected: PASS. Runtime contract remains pending for Task 5.

- [x] **Step 7: Commit**

```bash
git add packages/workspace/src/catalog packages/workspace/src/index.ts packages/workspace/__tests__/catalog
git commit -m "feat(workspace): define workspace catalog domain"
```

## Task 5: Implement the Local Y.Doc WorkspaceCatalog

**Files:**
- Create: `packages/workspace/src/catalog/LocalWorkspaceCatalog.ts`
- Modify: `packages/workspace/src/catalog/index.ts`
- Modify: `packages/workspace/src/index.ts`
- Delete after consumer migration: `packages/workspace/src/doc/WorkspaceIndex.ts`
- Test: `packages/workspace/__tests__/catalog/LocalWorkspaceCatalog.test.ts`
- Test: `packages/workspace/__tests__/catalog/WorkspaceCatalog.invariants.test.ts`

- [x] **Step 1: Add a failing persistence/reopen test**

Open the catalog with an injected deterministic ID generator, obtain local identity and Team, create Project/Draft/visits, destroy, reopen, and assert IDs and data are unchanged. Assert Team stores `name === 'Default'`, initialization consumed IDs only on first open, and reopening neither changes IDs nor generates replacement identity/Team IDs.

- [x] **Step 2: Add a failing no-legacy-read test**

Seed the old `workspace-index` database, then open the new catalog and assert the legacy record is absent. This proves no accidental migration.

- [x] **Step 3: Run focused tests**

```bash
pnpm --filter @repo/workspace test -- __tests__/catalog/LocalWorkspaceCatalog.test.ts
```

Expected: FAIL.

- [x] **Step 4: Implement the local adapter by extracting proven WorkspaceIndex mechanics**

Reuse:

- `Persistence`,
- `createRefCountedPool`,
- Y.Map observation,
- `transact`,
- `indexAfter` and `sortedEntriesBySysIndex`.

Use a new database name such as `designer-workspace-catalog-v1`. Store root maps for identity, teams, projects, workspaces, and visits.

Expose `createLocalWorkspaceCatalog({ generateId?: () => string })`; its default delegates to shared `generateId()`. Use that seam only when initializing the persisted local identity and default Team. Reopening must reuse their canonical stored IDs.

- [x] **Step 5: Enforce mutations before writing**

- Project must exist, be in the same Team, and not be trashed.
- Rename uses a trimmed, non-empty name; duplicate names are valid.
- Move replaces the location atomically.
- Trash stamps `trashedAt`.
- Visit key is `${userId}:${workspaceId}` and updates in place.

- [x] **Step 6: Run contract, invariant, and adapter tests**

```bash
pnpm --filter @repo/workspace test -- __tests__/catalog
pnpm --filter @repo/workspace check-types
```

Expected: PASS.

- [x] **Step 7: Commit**

Do not delete WorkspaceIndex yet if a product consumer still imports it.

```bash
git add packages/workspace/src/catalog packages/workspace/src/index.ts packages/workspace/__tests__/catalog
git commit -m "feat(workspace): add local workspace catalog adapter"
```

## Task 6: Inject WorkspaceCatalog and Add TanStack Query Hooks

**Files:**
- Modify: `packages/client/product/src/composition.ts`
- Create: `packages/client/product/src/createLocalProductServices.ts`
- Modify: `packages/client/product/package.json`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `apps/web/src/productComposition.ts`
- Modify: `apps/native/src/productComposition.ts`
- Create: `packages/client/product/src/features/workspace-catalog/context/WorkspaceCatalogContext.ts`
- Create: `packages/client/product/src/features/workspace-catalog/context/WorkspaceCatalogProvider.tsx`
- Create: `packages/client/product/src/features/workspace-catalog/queries/queryKeys.ts`
- Create: `packages/client/product/src/features/workspace-catalog/queries/useCurrentTeam.ts`
- Create: `packages/client/product/src/features/workspace-catalog/queries/useProjects.ts`
- Create: `packages/client/product/src/features/workspace-catalog/queries/useWorkspaceCollection.ts`
- Create: `packages/client/product/src/features/workspace-catalog/mutations/useWorkspaceMutations.ts`
- Create: `packages/client/product/src/features/workspace-catalog/index.ts`
- Test: `packages/client/product/__tests__/features/workspace-catalog/WorkspaceCatalogProvider.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-catalog/queries.dom.test.tsx`

- [x] **Step 1: Write failing provider and invalidation tests**

Provide a fake catalog through ProductComposition. Assert:

- hooks call only the port,
- query keys distinguish Recent, Drafts, and Project queries,
- local catalog queries execute with `networkMode: 'always'` while the browser reports offline,
- cached catalog reads are reused until an explicit catalog event or mutation invalidates them,
- a catalog subscription invalidates catalog queries,
- Provider destroys only the catalog instance it created.

- [x] **Step 2: Run tests and verify failure**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-catalog
```

Expected: FAIL.

- [x] **Step 3: Extend ProductComposition with a catalog factory and product-owned local composition**

```ts
interface ProductServices {
  createWorkspaceCatalog(): Promise<WorkspaceCatalog>;
}

interface ProductComposition {
  screens: ProductScreens;
  services: ProductServices;
}
```

Implement and export `createLocalProductServices()` inside `@repo/product`; add its explicit subpath to the product package exports. That factory may import `createLocalWorkspaceCatalog` because the product package already depends on `@repo/workspace`. Web and native import the product factory from `@repo/product/createLocalProductServices` and inject its result, so neither app adds a direct `@repo/workspace` dependency. A future paid web composition can replace only `services.createWorkspaceCatalog` with a remote implementation.

- [x] **Step 4: Implement Provider without raw `useEffect`**

Use the project's existing mount/external-store utilities. Provider owns async readiness, subscription cleanup, and catalog teardown. Loading/error UI belongs to ProductApp's provider boundary.

- [x] **Step 5: Implement query hooks and mutation invalidation**

UI receives domain summaries and mutation functions. It never imports Yjs, IndexedDB, LocalWorkspaceCatalog, or the old WorkspaceIndex. For the local-only tier, catalog queries and mutations use `networkMode: 'always'`, event-driven invalidation, and a long/infinite `staleTime`; do not persist the TanStack cache because Y.Doc/IndexedDB remains the durable source of truth. Keep this policy scoped to workspace-catalog hooks so future network API queries retain normal offline behavior.

- [x] **Step 6: Run tests and typechecks**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-catalog
pnpm --filter @repo/product check-types
pnpm --filter web check-types
pnpm --filter native check-types
```

Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add packages/client/product/src/features/workspace-catalog packages/client/product/src/ProductApp.tsx packages/client/product/src/composition.ts packages/client/product/src/createLocalProductServices.ts packages/client/product/package.json apps/web/src/productComposition.ts apps/native/src/productComposition.ts packages/client/product/__tests__/features/workspace-catalog
git commit -m "feat(product): inject workspace catalog service"
```

## Task 7: Route IDs, Imports, Editor Names, and Visits Through the Catalog

**Files:**
- Create: `packages/client/product/src/features/workspace-catalog/application/createWorkspace.ts`
- Create: `packages/client/product/src/features/workspace-catalog/application/registerImportedWorkspace.ts`
- Modify: `packages/workspace/src/operations/createImportedWorkspace.ts`
- Modify: `packages/client/product/src/features/figma-import/importFigFile.ts`
- Modify: `packages/client/product/src/features/web-import/core/importWebPage.ts`
- Modify: `packages/client/product/src/features/web-import/ui/ImportFromWebButton.tsx`
- Delete or replace: `packages/client/product/__tests__/features/workspace-picker/WorkspacePicker.import.dom.test.tsx`
- Modify: `packages/client/product/src/features/editor/core/workspace/useBootstrapWorkspace.ts`
- Modify: `packages/client/product/src/features/editor/core/hooks/useWorkspace.ts`
- Modify: `packages/client/product/src/features/e2e-fixtures/E2EFixtureLauncher.tsx`
- Modify: `packages/client/product/src/features/e2e-fixtures/productionReset.ts`
- Delete: `packages/client/product/src/features/editor/core/hooks/useWorkspace.ts` only if all exports are replaced; otherwise retain the filename as catalog-backed editor hooks.
- Delete: `packages/workspace/src/doc/WorkspaceIndex.ts`
- Modify: `packages/workspace/src/index.ts`
- Test: `packages/workspace/__tests__/operations/createImportedWorkspace.test.ts`
- Test: `packages/client/product/__tests__/features/workspace-catalog/createWorkspace.test.ts`
- Test: `packages/client/product/src/features/editor/core/workspace/__tests__/useBootstrapWorkspace.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/figma-import/importFigFile.catalog.test.ts`
- Test: `packages/client/product/__tests__/features/web-import/core/importWebPage.test.ts`
- Test: `packages/client/product/__tests__/e2e-fixtures/E2EFixtureLauncher.dom.test.tsx`
- Test: `packages/client/product/__tests__/e2e-fixtures/E2EFixtureLauncher.failures.dom.test.tsx`
- Test: `packages/client/product/__tests__/e2e-fixtures/E2EResetControls.dom.test.tsx`
- Test: `packages/client/product/__tests__/e2e-fixtures/resetCoordinator.test.ts`

- [x] **Step 1: Write failing Nano ID seam tests**

Inject an ID factory into the application use cases, default that factory to shared `generateId()`, create normal and imported Workspaces, and assert both receive the factory's canonical ID. Keep tests scoped through dependency injection instead of mutating global generator state.

- [x] **Step 2: Write failing import registration tests**

Assert:

- successful population registers the requested location,
- failed population creates no catalog entry,
- the pooled document handoff still works,
- Draft and Project imports pass distinct locations.

- [x] **Step 3: Write a failing visit test**

Successful editor bootstrap records a visit. Failed bootstrap records none. Reopening updates the same composite visit.

- [x] **Step 4: Run focused tests**

```bash
pnpm --filter @repo/workspace test -- __tests__/operations/createImportedWorkspace.test.ts
pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-catalog/createWorkspace.test.ts \
  __tests__/features/figma-import/importFigFile.catalog.test.ts \
  __tests__/features/web-import/core/importWebPage.test.ts
pnpm --filter @repo/product test -- --project dom \
  src/features/editor/core/workspace/__tests__/useBootstrapWorkspace.dom.test.tsx
```

Expected: FAIL.

- [x] **Step 5: Make ID generation an application responsibility**

```ts
const workspaceId = generateId() as WorkspaceId;
await catalog.createWorkspace({
  id: workspaceId,
  name: 'Untitled',
  location,
  actorId,
  at: Date.now(),
});
```

Low-level WorkspaceDoc helpers receive the ID; they do not generate a second ID.

- [x] **Step 6: Make import registration injectable**

Refactor the low-level import helper to accept `workspaceId` and an async `register` callback executed only after successful population. Preserve handoff timing and cleanup.

- [x] **Step 7: Replace editor WorkspaceIndex reads**

Workspace title/rename uses catalog queries/mutations. Bootstrap calls `recordVisit`. Remove automatic creation of unknown index entries.

- [x] **Step 8: Migrate bootstrap and every E2E fixture consumer, then remove WorkspaceIndex**

Update the colocated `useBootstrapWorkspace` test and all E2E fixture launcher/reset tests, mocks, setup, and cleanup to inject or reset WorkspaceCatalog rather than WorkspaceIndex. Preserve fixture document handoff, failure cleanup, and production-reset behavior. Move the old WorkspacePicker import assertions into catalog/import coverage and delete that picker-specific test before removing the picker route.

After:

```bash
rg -n "WorkspaceIndex|createWorkspaceIndex|useWorkspaceIndex" packages apps
```

Expected: no production matches. Test fixture type names must also be migrated or deliberately local to tests.

- [x] **Step 9: Run import, workspace, and type tests**

```bash
pnpm --filter @repo/workspace test
pnpm --filter @repo/workspace check-types
pnpm --filter @repo/product test -- --project unit
pnpm --filter @repo/product test -- --project dom src/features/editor/core/workspace/__tests__/useBootstrapWorkspace.dom.test.tsx
pnpm --filter @repo/product test -- --project dom __tests__/e2e-fixtures
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [x] **Step 10: Commit**

```bash
git add packages/workspace packages/client/product/src/features packages/client/product/__tests__
git commit -m "refactor(workspace): route creation and visits through catalog"
```

## Task 8: Add Dashboard Routes and WorkspaceAppShell

**Files:**
- Modify: `packages/client/product/src/navigation/routes.ts`
- Modify: `packages/client/product/src/navigation/RouterProvider.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `packages/client/product/src/composition.ts`
- Create: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceSidebar.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceTopBar.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/index.ts`
- Test: `packages/client/product/__tests__/navigation/routes.test.ts`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/WorkspaceAppShell.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/WorkspaceSidebar.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/WorkspaceTopBar.dom.test.tsx`

- [x] **Step 1: Write failing route table tests**

Cover parse and serialization for `/`, `/recent`, `/drafts`, `/projects`, `/projects/:projectId`, and existing editor/bench/spike routes. Assert unknown routes return Agent rather than the old picker.

- [x] **Step 2: Write failing shell geometry tests**

Render with AI history expanded/collapsed and assert:

- left panel occupies its grid track,
- right panel uses RightTrack,
- Main width changes,
- Main content remains centered within Main,
- right toggle stays mounted while history is collapsed.

- [x] **Step 3: Write failing sidebar and top-bar behavior tests**

Assert WorkspaceSidebar:

- renders Agent, Recent, Drafts, and Projects as real navigation links,
- derives the active item from the current Route rather than local selection state,
- renders the persisted Team base name as `${team.name}'s Team`,
- exposes the shared left-panel collapse control.

Assert WorkspaceTopBar:

- invokes the injected host/navigation back and forward actions,
- preserves the existing titlebar/drag-region behavior and interactive exclusions.

- [x] **Step 4: Run tests**

```bash
pnpm --filter @repo/product test -- --project unit __tests__/navigation/routes.test.ts
pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/WorkspaceAppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/WorkspaceSidebar.dom.test.tsx \
  __tests__/features/workspace-dashboard/WorkspaceTopBar.dom.test.tsx
```

Expected: FAIL.

- [x] **Step 5: Extend the Route union and AppRoutes**

Use explicit screen variants:

```ts
| { screen: 'agent' }
| { screen: 'recent' }
| { screen: 'drafts' }
| { screen: 'projects' }
| { screen: 'project'; projectId: string }
```

Remove the picker route and picker screen substitution.

- [x] **Step 6: Build WorkspaceAppShell and its navigation surfaces as an explicit composition**

It owns dashboard collapse controllers and renders slots/pages through children. Implement WorkspaceSidebar against router state and the current-Team query, including the shared collapse control and `Default's Team` formatting. Implement WorkspaceTopBar by calling the existing injected `back()` and `forward()` host/navigation capabilities without inventing unavailable history-state APIs, while preserving titlebar drag behavior. The shell does not import editor components.

- [x] **Step 7: Run tests and typecheck**

```bash
pnpm --filter @repo/product test -- --project unit __tests__/navigation/routes.test.ts
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add packages/client/product/src/navigation packages/client/product/src/ProductApp.tsx packages/client/product/src/composition.ts packages/client/product/src/features/workspace-dashboard packages/client/product/__tests__/navigation packages/client/product/__tests__/features/workspace-dashboard
git commit -m "feat(product): add workspace dashboard shell and routes"
```

## Task 9: Add Agent and Shared AI History UI

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/agent/AgentPage.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryPanel.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/AgentPage.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/AiHistoryPanel.dom.test.tsx`

- [ ] **Step 1: Write failing accessible UI tests**

Assert:

- `/` renders Agent,
- composer has an accessible prompt textbox and disabled/non-mutating submit affordance,
- examples are buttons but do not run backend mutations,
- AI history appears on Agent and remains the same component for a second stub page,
- collapsing history recenters Agent in available Main space.

- [ ] **Step 2: Run tests and verify failure**

```bash
pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/AgentPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/AiHistoryPanel.dom.test.tsx
```

Expected: FAIL.

- [ ] **Step 3: Implement UI using existing tokens and controls**

Do not add API calls, fake chat persistence, new spacing constants, or screenshot-specific restyling.

- [ ] **Step 4: Run tests**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product/src/features/workspace-dashboard packages/client/product/src/ProductApp.tsx packages/client/product/__tests__/features/workspace-dashboard
git commit -m "feat(product): add agent and AI history UI"
```

## Task 10: Build Collection Primitives, Recent, and Drafts

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/collections/CollectionPage.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/WorkspaceGrid.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/WorkspaceCard.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/CollectionLoading.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/CollectionError.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/CollectionEmpty.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/pages/RecentPage.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/pages/DraftsPage.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `packages/client/product/src/features/figma-import/importFigFile.ts`
- Modify: `packages/client/product/src/features/web-import/ui/ImportFromWebButton.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/CollectionPages.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/DraftsActions.dom.test.tsx`

- [ ] **Step 1: Write a failing composition-parity test**

Render Recent and Drafts with different fake query results. Assert both use the same CollectionPage landmarks, WorkspaceGrid semantics, WorkspaceCard markup, loading/error components, and empty-state layout.

- [ ] **Step 2: Write failing data/action tests**

Assert:

- Recent shows Draft and Project Workspaces ordered by visit time,
- Recent never renders Project entities and has no Create action,
- Drafts shows only current-user Drafts,
- Create Draft produces `Untitled` Draft placement and navigates to editor,
- both import actions receive Draft placement.

- [ ] **Step 3: Run tests**

```bash
pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/CollectionPages.dom.test.tsx \
  __tests__/features/workspace-dashboard/DraftsActions.dom.test.tsx
```

Expected: FAIL.

- [ ] **Step 4: Implement CollectionPage as compound children composition**

No `mode` prop. Pages explicitly compose Header, Toolbar, Content, and Empty.

- [ ] **Step 5: Implement WorkspaceCard**

Reuse `previewStyle`, persisted thumbnail reference, existing typography, focus styles, and navigation. Defer secondary actions to Task 12 but reserve an action slot through composition rather than boolean props.

- [ ] **Step 6: Implement Recent and Drafts**

Use the catalog query hooks and creation/import application services. Keep AI history supplied by WorkspaceAppShell.

- [ ] **Step 7: Run tests and typecheck**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/client/product/src/features/workspace-dashboard packages/client/product/src/ProductApp.tsx packages/client/product/src/features/figma-import packages/client/product/src/features/web-import packages/client/product/__tests__/features/workspace-dashboard
git commit -m "feat(product): add recent and drafts collections"
```

## Task 11: Add Projects and Project Detail With the Same Collection UI

**Files:**
- Create: `packages/client/product/src/features/workspace-catalog/application/createProject.ts`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/ProjectGrid.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/collections/ProjectCard.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/dialogs/CreateProjectDialog.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/pages/ProjectsPage.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/pages/ProjectPage.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/ProjectsPage.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/ProjectPage.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/ProjectCollectionParity.dom.test.tsx`
- Test: `packages/client/product/__tests__/features/workspace-catalog/createProject.test.ts`

- [ ] **Step 1: Write failing Project creation tests**

Inject an ID factory into `createProject`, default it to shared `generateId()`, and assert the returned Project uses that canonical ID. Assert Project name is trimmed, cannot be empty, may duplicate another Project name, creates in the current Team, and navigates to `/projects/:projectId`.

- [ ] **Step 2: Write a failing Project-card test**

Assert:

- static compressed preview is derived from every non-trashed Workspace,
- no arbitrary three-item slice is applied,
- previews are non-interactive in this delivery,
- clicking the card opens Project,
- no carousel dependency or advanced selection controls appear.

- [ ] **Step 3: Write a failing Project-detail parity test**

Compare ProjectPage with Recent/Drafts and assert it uses the same CollectionPage, WorkspaceGrid, WorkspaceCard, toolbar structure, loading/error presentation, and empty-state layout. Only breadcrumb, query, and create/import actions differ.

- [ ] **Step 4: Run tests**

```bash
pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/ProjectsPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/ProjectPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/ProjectCollectionParity.dom.test.tsx
pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-catalog/createProject.test.ts
```

Expected: FAIL.

- [ ] **Step 5: Implement ProjectsPage and CreateProjectDialog**

Implement the `createProject` application use case with injected/default ID generation, then use it from CreateProjectDialog. Use explicit ProjectGrid/ProjectCard components. Do not reuse WorkspaceCard for Project entities.

- [ ] **Step 6: Implement ProjectPage by composing existing collection pieces**

Project creation/import actions pass the current Project placement. Invalid or trashed Project renders the specified not-found state.

- [ ] **Step 7: Run tests and typecheck**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/client/product/src/features/workspace-catalog/application/createProject.ts packages/client/product/src/features/workspace-dashboard packages/client/product/src/ProductApp.tsx packages/client/product/__tests__/features/workspace-dashboard packages/client/product/__tests__/features/workspace-catalog/createProject.test.ts
git commit -m "feat(product): add projects and project collections"
```

## Task 12: Add Workspace Rename, Move, Trash, and Show-in-Project

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/actions/WorkspaceActionsMenu.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/dialogs/RenameWorkspaceDialog.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/dialogs/MoveWorkspaceDialog.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/collections/WorkspaceCard.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/pages/RecentPage.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/pages/DraftsPage.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/pages/ProjectPage.tsx`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/WorkspaceActions.dom.test.tsx`

- [ ] **Step 1: Write failing action-surface tests**

Assert the same actions are reachable through overflow and ContextMenu, stop card navigation, and are keyboard accessible.

- [ ] **Step 2: Write failing rename tests**

Assert dialog preselects current name, trims input, rejects empty, permits duplicates, remains on route, and updates visible cards.

- [ ] **Step 3: Write failing move tests**

Assert destination list:

- includes current user's Drafts,
- includes non-trashed Projects in the current Team,
- excludes current location,
- disables Move when there is no alternative.

After success, Draft/Project cards disappear when their query no longer matches; Recent remains with updated location.

- [ ] **Step 4: Write failing trash and Show-in-project tests**

Trash requires ConfirmDialog, preserves WorkspaceDoc, removes the card, and shows empty state if last. Show in project appears only for Project Workspaces on Recent and navigates correctly.

- [ ] **Step 5: Run tests**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard/WorkspaceActions.dom.test.tsx
```

Expected: FAIL.

- [ ] **Step 6: Implement dialogs and composed menu**

Use existing ContextMenu, Dialog/Input/Button primitives, ConfirmDialog, and toast host. Do not extend `RenameDuplicateDeleteMenu` with booleans for unrelated actions.

- [ ] **Step 7: Run dashboard tests and typecheck**

```bash
pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard
pnpm --filter @repo/product check-types
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/client/product/src/features/workspace-dashboard packages/client/product/__tests__/features/workspace-dashboard
git commit -m "feat(product): add workspace collection actions"
```

## Task 13: Remove the Picker and Run Full Verification

**Files:**
- Delete: `packages/client/product/src/features/workspace-picker/WorkspacePicker.tsx`
- Delete: `packages/client/product/src/features/workspace-picker/index.ts`
- Delete or update: `packages/client/product/__tests__/features/workspace-picker/WorkspacePicker.import.dom.test.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `packages/client/product/src/composition.ts`
- Modify: `packages/client/product/src/features/e2e-fixtures/productionReset.ts`
- Modify: any files found by final legacy searches

- [ ] **Step 1: Prove the picker and index are no longer production dependencies**

```bash
rg -n "WorkspacePicker|workspace-picker|WorkspaceIndex|createWorkspaceIndex|useWorkspaceIndex" packages apps
```

Expected before cleanup: only known legacy files/tests. Expected after cleanup: no production matches.

- [ ] **Step 2: Run formatting on touched files**

```bash
pnpm exec prettier --write \
  packages/client/product/src \
  packages/client/product/__tests__ \
  packages/workspace/src \
  packages/workspace/__tests__ \
  apps/web/src/productComposition.ts \
  apps/native/src/productComposition.ts
```

- [ ] **Step 3: Run package tests and typechecks**

```bash
pnpm --filter @repo/workspace test
pnpm --filter @repo/workspace check-types
pnpm --filter @repo/product test
pnpm --filter @repo/product check-types
pnpm --filter web test
pnpm --filter web check-types
pnpm --filter native check-types
```

Expected: all PASS.

- [ ] **Step 4: Run lint and production-boundary checks**

```bash
pnpm --filter @repo/workspace lint
pnpm --filter @repo/product lint
pnpm lint:platform-boundaries
pnpm --filter @repo/product test:production-bundles
```

Expected: all PASS.

- [ ] **Step 5: Run focused web smoke verification**

```bash
pnpm --filter web build
pnpm --filter e2e test:web:smoke
```

Expected: build succeeds and smoke suite passes. If the existing smoke suite assumes the picker, update its expected landing route to Agent before rerunning.

- [ ] **Step 6: Perform manual visual checks**

Verify:

- Agent is default.
- Workspace left sidebar and AI history right track reserve space.
- Main recenters when either dashboard panel collapses.
- Recent, Drafts, and Project detail have the same collection UI.
- Projects uses Project cards and static Workspace stacks.
- Editor canvas stays full-window below chrome.
- Editor inspector remains an overlay.
- Zoom remains editor-only.
- macOS resize does not expose stale canvas geometry.

- [ ] **Step 7: Review working tree**

```bash
git status --short
git diff --check
git diff --stat origin/main...HEAD
```

Expected: only intentional files; no whitespace errors.

- [ ] **Step 8: Commit final cleanup**

```bash
git add packages apps
git commit -m "chore(product): remove legacy workspace picker"
```

- [ ] **Step 9: Request code review**

Use `@requesting-code-review` against the implementation diff. Address only verified issues, rerun affected tests, then use `@verification-before-completion` before handoff.
