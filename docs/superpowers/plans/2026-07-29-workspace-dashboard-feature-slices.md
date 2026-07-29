# Workspace Dashboard Feature Slices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refactor the workspace dashboard from generic technical buckets into route-owned vertical slices plus explicit shared dashboard capabilities without changing behavior.

**Architecture:** `agent`, `recent`, `drafts`, and `projects` own route orchestration. `workspace-collection`, `workspace-actions`, `shell`, and `ai-history` are one-way shared dashboard capabilities. `ProductApp` continues to consume the stable `workspace-dashboard/index.ts` public API, while an architecture test enforces folder ownership, dependency direction, cycle freedom, and the absence of internal root-barrel imports.

**Tech Stack:** React 19, TypeScript, Vitest projects (`dom`, `unit`, type tests), Testing Library, TanStack Query, Vite, pnpm workspace, ESLint.

**Design:** `docs/superpowers/specs/2026-07-29-workspace-dashboard-feature-slices-design.md`

**Required practices:** Use `@test-driven-development` for every boundary change, `@vercel-composition-patterns` when adjusting compound component imports, `@no-use-effect` for React changes, and `@verification-before-completion` before the final handoff. This is a behavior-preserving refactor: do not change routes, UI, copy, spacing, persistence, queries, mutation policy, Y.Doc ownership, or runtime semantics.

---

## Final File Map

### Production

```text
packages/client/product/src/features/
├── web-import/
│   └── index.ts
└── workspace-dashboard/
    ├── agent/
    │   └── AgentPage.tsx
    ├── ai-history/
    │   └── AiHistoryPanel.tsx
    ├── architecture/
    │   └── (no production files)
    ├── drafts/
    │   └── DraftsPage.tsx
    ├── projects/
    │   ├── CreateProjectDialog.tsx
    │   ├── ProjectCard.tsx
    │   ├── ProjectGrid.tsx
    │   ├── ProjectPage.tsx
    │   └── ProjectsPage.tsx
    ├── recent/
    │   └── RecentPage.tsx
    ├── shell/
    │   ├── WorkspaceAppShell.tsx
    │   ├── WorkspaceSidebar.tsx
    │   └── WorkspaceTopBar.tsx
    ├── workspace-actions/
    │   ├── MoveWorkspaceDialog.tsx
    │   ├── RenameWorkspaceDialog.tsx
    │   └── WorkspaceActionsMenu.tsx
    ├── workspace-collection/
    │   ├── CollectionEmpty.tsx
    │   ├── CollectionError.tsx
    │   ├── CollectionLoading.tsx
    │   ├── CollectionPage.tsx
    │   ├── WorkspaceCard.tsx
    │   └── WorkspaceGrid.tsx
    └── index.ts
```

The old production directories `actions`, `collections`, `dialogs`, and `pages` must not remain.

### Tests

```text
packages/client/product/__tests__/features/workspace-dashboard/
├── architecture/
│   ├── featureSlices.architecture.test.ts
│   └── legacyWorkspacePicker.architecture.test.ts
├── agent/
│   └── AgentPage.dom.test.tsx
├── ai-history/
│   └── AiHistoryPanel.dom.test.tsx
├── drafts/
│   ├── DraftsActions.dom.test.tsx
│   └── DraftsPage.dom.test.tsx
├── projects/
│   ├── ProjectCollectionParity.dom.test.tsx
│   ├── ProjectPage.dom.test.tsx
│   └── ProjectsPage.dom.test.tsx
├── recent/
│   └── RecentPage.dom.test.tsx
├── shell/
│   ├── WorkspaceAppShell.dom.test.tsx
│   ├── WorkspaceSidebar.dom.test.tsx
│   └── WorkspaceTopBar.dom.test.tsx
├── workspace-actions/
│   └── WorkspaceActions.dom.test.tsx
└── workspace-collection/
    ├── WorkspaceCard.dom.test.tsx
    └── collectionPageTestUtils.tsx
```

The old test directories `collections`, `dialogs`, `actions`, and `pages`, plus the root `WorkspaceActions.dom.test.tsx`, must not remain.

---

### Task 1: Expose Web Import Through a Public Feature Boundary

**Files:**
- Create: `packages/client/product/src/features/web-import/index.ts`
- Modify: `packages/client/product/src/features/workspace-dashboard/pages/DraftsPage.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/pages/ProjectPage.tsx`
- Create: `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`

- [x] **Step 1: Write the failing public-boundary test**

Create the architecture test with filesystem helpers and the first invariant:

```ts
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as dashboard from '@/features/workspace-dashboard';
import type { WorkspaceActionSurface } from '@/features/workspace-dashboard';

const DASHBOARD_SRC = new URL('../../../../src/features/workspace-dashboard/', import.meta.url);
const WEB_IMPORT_SRC = new URL('../../../../src/features/web-import/', import.meta.url);
const IMPORT_SPECIFIER =
  /\b(?:from\s*|import\s*(?:\(\s*)?)['"]([^'"]+)['"]\s*\)?/g;
const EXPECTED_PUBLIC_EXPORTS = [
  'AgentPage',
  'AiHistoryPanel',
  'CollectionEmpty',
  'CollectionError',
  'CollectionLoading',
  'CollectionPage',
  'DraftsPage',
  'ProjectCard',
  'ProjectGrid',
  'ProjectPage',
  'ProjectsPage',
  'RecentPage',
  'WorkspaceActionsMenu',
  'WorkspaceAppShell',
  'WorkspaceCard',
  'WorkspaceGrid',
  'WorkspaceSidebar',
  'WorkspaceTopBar',
] as const;

function typeScriptSources(directory: string): readonly string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return typeScriptSources(path);
    return /\.[cm]?[jt]sx?$/.test(entry) ? [path] : [];
  });
}

function importSpecifiers(source: string): readonly string[] {
  return [...source.matchAll(IMPORT_SPECIFIER)].map((match) => match[1]!);
}

function isDashboardWebImportDeepPath(sourceFile: string, specifier: string): boolean {
  if (specifier.startsWith('@/features/web-import/')) return true;
  if (!specifier.startsWith('.')) return false;

  const resolved = resolve(dirname(sourceFile), specifier);
  const fromWebImportRoot = relative(WEB_IMPORT_SRC.pathname, resolved);
  return fromWebImportRoot !== '' && !fromWebImportRoot.startsWith('..');
}

describe('workspace dashboard feature-slice architecture', () => {
  it('preserves the complete dashboard public API throughout the refactor', () => {
    expect(Object.keys(dashboard).sort()).toEqual([...EXPECTED_PUBLIC_EXPORTS].sort());

    const surface: WorkspaceActionSurface = { kind: 'recent' };
    expect(surface.kind).toBe('recent');
  });

  it('consumes web-import through its public feature entrypoint', () => {
    const deepImports = typeScriptSources(DASHBOARD_SRC.pathname).flatMap((path) => {
      const forbiddenSpecifiers = importSpecifiers(readFileSync(path, 'utf8')).filter(
        (specifier) => isDashboardWebImportDeepPath(path, specifier),
      );
      return forbiddenSpecifiers.map(
        (specifier) => `${relative(DASHBOARD_SRC.pathname, path)} -> ${specifier}`,
      );
    });

    expect(deepImports).toEqual([]);
  });
});
```

Do not test by searching for the architecture-test's own token outside `DASHBOARD_SRC`.
The public API test is intentionally added before the first dashboard export-path move. Every later architecture run therefore proves that no runtime export or the type-only `WorkspaceActionSurface` contract was lost.

- [x] **Step 2: Run the test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts
```

Expected: FAIL listing `pages/DraftsPage.tsx` and `pages/ProjectPage.tsx`.

- [x] **Step 3: Add the public web-import entrypoint**

Create:

```ts
export { ImportFromWebButton } from './ui/ImportFromWebButton';
```

Change both dashboard pages to:

```ts
import { ImportFromWebButton } from '@/features/web-import';
```

Do not export internal conversion, capture, or mutation implementation from this entrypoint.

- [x] **Step 4: Run focused tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/collections/DraftsActions.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectPage.dom.test.tsx
corepack pnpm --filter @repo/product check-types
```

Expected: architecture test PASS, Draft/Project import behavior unchanged, typecheck PASS.

- [x] **Step 5: Commit**

```bash
git add \
  packages/client/product/src/features/web-import/index.ts \
  packages/client/product/src/features/workspace-dashboard/pages/DraftsPage.tsx \
  packages/client/product/src/features/workspace-dashboard/pages/ProjectPage.tsx \
  packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts
git commit -m "refactor(product): expose web import capability"
```

---

### Task 2: Move Workspace Organization Into Its Capability Slice

**Files:**
- Move: `packages/client/product/src/features/workspace-dashboard/actions/WorkspaceActionsMenu.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-actions/WorkspaceActionsMenu.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/dialogs/RenameWorkspaceDialog.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-actions/RenameWorkspaceDialog.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/dialogs/MoveWorkspaceDialog.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-actions/MoveWorkspaceDialog.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/dialogs/CreateProjectDialog.tsx` → `packages/client/product/src/features/workspace-dashboard/projects/CreateProjectDialog.tsx`
- Move: `packages/client/product/__tests__/features/workspace-dashboard/WorkspaceActions.dom.test.tsx` → `packages/client/product/__tests__/features/workspace-dashboard/workspace-actions/WorkspaceActions.dom.test.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/collections/WorkspaceCard.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/pages/ProjectsPage.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/index.ts`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`

- [x] **Step 1: Extend the architecture test for action ownership**

Add source-folder and test-folder helpers:

```ts
const DASHBOARD_TESTS = new URL('../', import.meta.url);

function directDirectories(directory: string): readonly string[] {
  return readdirSync(directory)
    .filter((entry) => statSync(join(directory, entry)).isDirectory())
    .sort();
}
```

Add a failing invariant:

```ts
it('owns organization UI in workspace-actions and project creation in projects', () => {
  const sourceDirectories = directDirectories(DASHBOARD_SRC.pathname);
  const testDirectories = directDirectories(DASHBOARD_TESTS.pathname);

  expect(sourceDirectories).not.toContain('actions');
  expect(sourceDirectories).not.toContain('dialogs');
  expect(testDirectories).not.toContain('actions');
  expect(testDirectories).not.toContain('dialogs');
  expect(exists(join(DASHBOARD_TESTS.pathname, 'WorkspaceActions.dom.test.tsx'))).toBe(false);
});
```

Use an existence helper instead of `statSync` for the root file so the final test does not throw after the move:

```ts
function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}
```

- [x] **Step 2: Run the test and verify RED**

Run the Task 1 architecture command.

Expected: FAIL because `actions`, `dialogs`, and root `WorkspaceActions.dom.test.tsx` still exist.

- [x] **Step 3: Move the production files with ownership-preserving paths**

Use `apply_patch` move operations. Update private imports:

- `WorkspaceCard` imports `WorkspaceActionsMenu` from `../workspace-actions/WorkspaceActionsMenu`.
- `WorkspaceActionsMenu` imports both dialogs from its own folder.
- `ProjectsPage` imports `CreateProjectDialog` from `../projects/CreateProjectDialog` or `./CreateProjectDialog` after Task 4; prefer the final `./CreateProjectDialog` path only once `ProjectsPage` is moved.

At this intermediate stage, use the correct relative path from `pages/ProjectsPage.tsx`:

```ts
import { CreateProjectDialog } from '../projects/CreateProjectDialog';
```

Update `workspace-dashboard/index.ts` to export the same symbols from their new paths. No export may be removed.

- [x] **Step 4: Move the action test and repair only path-relative imports**

Move the test with `apply_patch`. Change:

```ts
import { fakeTeamId, fakeUserId } from '../../workspace-catalog/fakeCatalog';
```

Preserve all existing test names and assertions. Do not rewrite behavior while moving ownership.

- [x] **Step 5: Run focused tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/workspace-actions/WorkspaceActions.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectsPage.dom.test.tsx
corepack pnpm --filter @repo/product check-types
```

Expected: architecture PASS, Workspace actions 11/11 PASS, Projects tests PASS, typecheck PASS.

- [x] **Step 6: Prove old paths are gone**

Run:

```bash
rg -n "workspace-dashboard/(actions|dialogs)" packages/client/product
```

Expected: no results.

- [x] **Step 7: Commit**

```bash
git add -A packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard
git commit -m "refactor(product): group workspace actions by capability"
```

---

### Task 3: Extract the Shared Workspace Collection Capability

**Files:**
- Move: `packages/client/product/src/features/workspace-dashboard/collections/CollectionEmpty.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionEmpty.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/CollectionError.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionError.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/CollectionLoading.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionLoading.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/CollectionPage.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionPage.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/WorkspaceCard.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-collection/WorkspaceCard.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/WorkspaceGrid.tsx` → `packages/client/product/src/features/workspace-dashboard/workspace-collection/WorkspaceGrid.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/ProjectCard.tsx` → `packages/client/product/src/features/workspace-dashboard/projects/ProjectCard.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/collections/ProjectGrid.tsx` → `packages/client/product/src/features/workspace-dashboard/projects/ProjectGrid.tsx`
- Split/Delete: `packages/client/product/__tests__/features/workspace-dashboard/collections/CollectionPages.dom.test.tsx`
- Create: `packages/client/product/__tests__/features/workspace-dashboard/workspace-collection/WorkspaceCard.dom.test.tsx`
- Create: `packages/client/product/__tests__/features/workspace-dashboard/recent/RecentPage.dom.test.tsx`
- Create: `packages/client/product/__tests__/features/workspace-dashboard/drafts/DraftsPage.dom.test.tsx`
- Modify: route pages and project components that import moved files
- Modify: `packages/client/product/src/features/workspace-dashboard/index.ts`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`

- [x] **Step 1: Extend the architecture test for collection ownership**

Add:

```ts
it('keeps Workspace collections in workspace-collection and Project cards in projects', () => {
  expect(directDirectories(DASHBOARD_SRC.pathname)).not.toContain('collections');
  expect(directDirectories(DASHBOARD_TESTS.pathname)).not.toContain('collections');
});
```

- [x] **Step 2: Run the architecture test and verify RED**

Expected: FAIL because both source and test `collections` directories exist.

- [x] **Step 3: Split the mixed collection test without changing behavior**

Move the existing tests by responsibility:

`workspace-collection/WorkspaceCard.dom.test.tsx`:

- `composes an accessible editor link and optional card action slot`
- `falls back to the generated preview when a persisted thumbnail cannot load`

Import private capability components directly:

```ts
import { WorkspaceCard, WorkspaceGrid } from '@/features/workspace-dashboard';
```

Keep the public import here to preserve the public export contract. A separate architecture rule will prohibit only production-internal barrel imports.

`recent/RecentPage.dom.test.tsx`:

- `renders Recent catalog workspaces in visit order without project entities or ambiguous actions`

`drafts/DraftsPage.dom.test.tsx`:

- `asks the catalog for current-user Drafts and renders different results`
- `gives populated Recent and Drafts the same public collection semantics while keeping actions in the Drafts toolbar`
- `uses distinct empty copy and keeps Draft creation available`

Preserve fixtures, fake catalog behavior, and assertions exactly. Share test-only helpers only if duplication would otherwise be substantial; prefer a focused local helper over a new production abstraction.

- [x] **Step 4: Move the collection and project entity components**

Use `apply_patch` move operations. Update dependencies:

```text
workspace-collection/WorkspaceCard
  → ../workspace-actions/WorkspaceActionsMenu

projects/ProjectCard
  → ../workspace-catalog public hooks through @/features/workspace-catalog

route pages
  → ../workspace-collection/*

projects/ProjectsPage
  → ../projects/ProjectGrid (temporary) or ./ProjectGrid after Task 4
```

Do not merge WorkspaceCard and ProjectCard. Do not change props, accessible names, grid semantics, previews, or lazy-loading behavior.

- [x] **Step 5: Update the public index without changing its keys**

Change only export paths for:

```text
CollectionEmpty
CollectionError
CollectionLoading
CollectionPage
ProjectCard
ProjectGrid
WorkspaceCard
WorkspaceGrid
```

- [x] **Step 6: Run focused tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/workspace-collection/WorkspaceCard.dom.test.tsx \
  __tests__/features/workspace-dashboard/recent/RecentPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/drafts/DraftsPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectCollectionParity.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectsPage.dom.test.tsx
corepack pnpm --filter @repo/product check-types
```

Expected: all moved behavior tests PASS, parity PASS, typecheck PASS.

- [x] **Step 7: Prove old paths are gone**

Run:

```bash
rg -n "workspace-dashboard/collections" packages/client/product
```

Expected: no results.

- [x] **Step 8: Commit**

```bash
git add -A packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard
git commit -m "refactor(product): extract workspace collection capability"
```

---

### Task 4: Move Route Orchestration Into Vertical Slices

**Files:**
- Move: `packages/client/product/src/features/workspace-dashboard/pages/RecentPage.tsx` → `packages/client/product/src/features/workspace-dashboard/recent/RecentPage.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/pages/DraftsPage.tsx` → `packages/client/product/src/features/workspace-dashboard/drafts/DraftsPage.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/pages/ProjectsPage.tsx` → `packages/client/product/src/features/workspace-dashboard/projects/ProjectsPage.tsx`
- Move: `packages/client/product/src/features/workspace-dashboard/pages/ProjectPage.tsx` → `packages/client/product/src/features/workspace-dashboard/projects/ProjectPage.tsx`
- Move: `packages/client/product/__tests__/features/workspace-dashboard/collections/DraftsActions.dom.test.tsx` → `packages/client/product/__tests__/features/workspace-dashboard/drafts/DraftsActions.dom.test.tsx`
- Move: `packages/client/product/__tests__/features/workspace-dashboard/legacyWorkspacePicker.architecture.test.ts` → `packages/client/product/__tests__/features/workspace-dashboard/architecture/legacyWorkspacePicker.architecture.test.ts`
- Modify: `packages/client/product/src/features/workspace-dashboard/index.ts`
- Modify: imports inside moved route files
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`

- [x] **Step 1: Extend the architecture test for route ownership**

Add:

```ts
it('owns route entrypoints in their feature slices', () => {
  expect(directDirectories(DASHBOARD_SRC.pathname)).not.toContain('pages');
  const testDirectories = directDirectories(DASHBOARD_TESTS.pathname);
  expect(testDirectories).not.toContain('pages');
  expect(testDirectories).not.toContain('collections');
  expect(testDirectories).not.toContain('actions');
  expect(testDirectories).not.toContain('dialogs');
  expect(exists(join(DASHBOARD_TESTS.pathname, 'legacyWorkspacePicker.architecture.test.ts'))).toBe(
    false,
  );
});
```

- [x] **Step 2: Run the architecture test and verify RED**

Expected: FAIL because source `pages`, test `collections`, and the root legacy architecture test remain.

- [x] **Step 3: Move the route entrypoints and repair relative imports**

Use `apply_patch` move operations.

Final dependency examples:

```ts
// recent/RecentPage.tsx
import { CollectionPage } from '../workspace-collection/CollectionPage';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';

// projects/ProjectsPage.tsx
import { CreateProjectDialog } from './CreateProjectDialog';
import { ProjectGrid } from './ProjectGrid';

// projects/ProjectPage.tsx
import { CollectionPage } from '../workspace-collection/CollectionPage';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
```

Route slices may import shared dashboard capabilities, catalog, figma-import, and the public web-import entrypoint. They must not import another route slice.

- [x] **Step 4: Move the Draft action and legacy boundary tests**

Move with `apply_patch`. `DraftsActions.dom.test.tsx` stays one level below `workspace-dashboard`, so preserve or minimally repair its relative fake-catalog imports.

`legacyWorkspacePicker.architecture.test.ts` moves one directory deeper. Change:

```ts
const PRODUCT_SRC = new URL('../../../../src/', import.meta.url);
```

The previous `../../../src/` path becomes invalid after the move. Do not change the legacy boundary's behavior.

- [x] **Step 5: Update public export paths**

Preserve the keys:

```ts
export { DraftsPage } from './drafts/DraftsPage';
export { ProjectPage } from './projects/ProjectPage';
export { ProjectsPage } from './projects/ProjectsPage';
export { RecentPage } from './recent/RecentPage';
```

- [x] **Step 6: Run route and composition tests**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/drafts \
  __tests__/features/workspace-dashboard/recent \
  __tests__/features/workspace-dashboard/projects \
  __tests__/ProductApp.dashboard.dom.test.tsx
corepack pnpm --filter @repo/product check-types
```

Expected: architecture PASS, all route tests PASS, ProductApp routing PASS, typecheck PASS.

- [x] **Step 7: Prove the generic route/test buckets are gone**

Run:

```bash
find packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard \
  -maxdepth 1 -type d -print | sort
```

Expected: no `pages`, `collections`, `actions`, or `dialogs`.

- [x] **Step 8: Commit**

```bash
git add -A packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard
git commit -m "refactor(product): organize dashboard routes by feature"
```

---

### Task 5: Enforce the Final Dependency Graph and Stable Public API

**Files:**
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`
- Modify if required: `packages/client/product/src/features/workspace-dashboard/index.ts`

- [x] **Step 1: Confirm the early public API contract stayed green**

Run the architecture test before adding graph parsing.

Expected: the complete runtime export list and `{ kind: 'recent' } satisfies WorkspaceActionSurface` contract from Task 1 remain green after every file move. If not, repair only `workspace-dashboard/index.ts` export paths before continuing.

- [x] **Step 2: Add dependency parsing and synthetic RED cases**

Reuse the `importSpecifiers` parser introduced in Task 1. It must continue to recognize:

- `import value from 'specifier'`,
- `import type ... from 'specifier'`,
- side-effect `import 'specifier'`,
- dynamic `import('specifier')`.

Map every parsed relative dashboard import to its top-level slice using `resolve` and `relative`. Map alias imports beginning with `@/features/workspace-dashboard/` the same way. Ignore external packages and imports outside the dashboard.

Treat `workspace-dashboard/index.ts` specially:

- exclude it as a graph source node because it is the public outbound re-export entrypoint,
- still scan every other production file and reject imports of `@/features/workspace-dashboard` that point back to the root barrel,
- retain `{ sourceFile, fromSlice, toSlice }` provenance for every parsed internal edge so errors name the offending file.

Define:

```ts
const ALLOWED_DEPENDENCIES = {
  agent: [],
  'ai-history': [],
  drafts: ['workspace-actions', 'workspace-collection'],
  projects: ['workspace-actions', 'workspace-collection'],
  recent: ['workspace-actions', 'workspace-collection'],
  shell: ['ai-history'],
  'workspace-actions': [],
  'workspace-collection': ['workspace-actions'],
} as const;
```

External catalog/import/shared dependencies are outside this internal slice matrix.

Write synthetic tests for the graph helper before scanning production:

```ts
it('rejects reverse capability imports and cycles', () => {
  expect(() =>
    assertAllowedDashboardGraph(
      new Map([
        ['workspace-actions', new Set(['workspace-collection'])],
      ]),
    ),
  ).toThrow(/workspace-actions.*workspace-collection/);

  expect(() =>
    assertAcyclic(
      new Map([
        ['shell', new Set(['ai-history'])],
        ['ai-history', new Set(['shell'])],
      ]),
    ),
  ).toThrow(/cycle/i);
});
```

Expected before the helpers exist: test/typecheck FAIL.

- [x] **Step 3: Implement the minimal graph helpers in the architecture test**

Keep these test-only. They must:

- report the source file and forbidden edge,
- reject any route-slice → route-slice import,
- reject reverse capability edges,
- detect cycles with a DFS visiting/visited set,
- reject production files importing `@/features/workspace-dashboard` without a subpath,
- exclude the public `index.ts` re-export file from graph-node construction,
- allow tests to import the public feature barrel.

Add one directory helper and use it for the real final trees:

```ts
const EXPECTED_SOURCE_DIRECTORIES = [
  'agent',
  'ai-history',
  'drafts',
  'projects',
  'recent',
  'shell',
  'workspace-actions',
  'workspace-collection',
] as const;

const EXPECTED_TEST_DIRECTORIES = [
  'agent',
  'ai-history',
  'architecture',
  'drafts',
  'projects',
  'recent',
  'shell',
  'workspace-actions',
  'workspace-collection',
] as const;

function assertAllowedDirectories(
  actual: readonly string[],
  expected: readonly string[],
): void {
  expect([...actual].sort()).toEqual([...expected].sort());
}
```

Add:

```ts
it('keeps source and tests in the exact approved slices', () => {
  assertAllowedDirectories(
    directDirectories(DASHBOARD_SRC.pathname),
    EXPECTED_SOURCE_DIRECTORIES,
  );
  assertAllowedDirectories(
    directDirectories(DASHBOARD_TESTS.pathname),
    EXPECTED_TEST_DIRECTORIES,
  );
});
```

Then add the production scan:

```ts
it('keeps production dependencies one-way and cycle-free', () => {
  const graph = buildDashboardGraph(typeScriptSources(DASHBOARD_SRC.pathname));
  assertAllowedDashboardGraph(graph);
  assertAcyclic(graph);
  expect(internalRootBarrelImports()).toEqual([]);
});
```

- [x] **Step 4: Run architecture, type, and dashboard tests**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard
corepack pnpm --filter @repo/product check-types
```

Expected: architecture contracts PASS, dashboard behavior remains fully green, typecheck PASS.

- [x] **Step 5: Mutation-check the architecture rules**

Temporarily introduce, one at a time, and then revert:

1. an internal `@/features/workspace-dashboard` import,
2. a `workspace-actions → workspace-collection` import,
3. a synthetic cycle,
4. a generic `pages` directory fixture under the test's temporary directory or a synthetic directory-list input passed through the same `assertAllowedDirectories` helper used for the real source/test trees.

Run the focused architecture test after each mutation.

Expected: each mutation fails for its intended reason. Restore the clean source before continuing.

- [x] **Step 6: Commit**

```bash
git add \
  packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts \
  packages/client/product/src/features/workspace-dashboard/index.ts
git commit -m "test(product): enforce dashboard feature boundaries"
```

---

### Task 6: Run Full Refactor Verification

**Files:**
- Modify only if a verified issue is found: files already moved in Tasks 1–5

- [x] **Step 1: Format touched files**

Run:

```bash
corepack pnpm exec prettier --write \
  packages/client/product/src/features/web-import/index.ts \
  packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard
```

- [x] **Step 2: Verify the target source and test structure**

Run:

```bash
find packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard \
  -maxdepth 2 -type f -print | sort
```

Expected: files match the final map; no generic source/test buckets.

Run the old dashboard-path proof across all product and app consumers:

```bash
rg -n "workspace-dashboard/(actions|collections|dialogs|pages)" \
  packages/client/product apps
```

Expected: no results.

Run the web-import public-boundary proof only against dashboard production:

```bash
rg -n "web-import/(api|convert|core|ui)" \
  packages/client/product/src/features/workspace-dashboard
```

Expected: no results. Dedicated tests inside `__tests__/features/web-import` may still import their owning feature internals.

- [x] **Step 3: Run product behavior and type verification**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/architecture \
  __tests__/features/workspace-catalog/createProject.test.ts \
  __tests__/features/workspace-catalog/createWorkspace.test.ts
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard \
  __tests__/ProductApp.dashboard.dom.test.tsx \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/features/workspace-catalog/queries.dom.test.tsx \
  __tests__/features/workspace-catalog/WorkspaceCatalogProvider.dom.test.tsx
corepack pnpm --filter @repo/product check-types
```

Expected: all focused dashboard, editor-shell, and workspace-catalog tests PASS with no type errors.

- [x] **Step 4: Run lint and platform boundaries**

Run:

```bash
corepack pnpm --filter @repo/product lint
corepack pnpm lint:platform-boundaries
corepack pnpm --filter @repo/product test:production-bundles
```

Expected: zero lint errors, platform boundaries PASS, production bundles report `web: clean` and `native: clean`. Existing unrelated warnings may remain unchanged.

- [x] **Step 5: Run app boundary verification**

Run:

```bash
corepack pnpm --filter web test
corepack pnpm --filter web check-types
corepack pnpm --filter native check-types
corepack pnpm --filter web build
```

Expected: web tests/typecheck/build PASS; native typecheck PASS. If a pnpm wrapper attempts an unrelated modules purge, use the repository-pinned `corepack pnpm` and report the exact environment issue without changing the lockfile.

- [x] **Step 6: Run final tree and diff checks**

Run:

```bash
git status --short
git diff --check origin/main...HEAD
git diff --stat HEAD~5..HEAD
```

Expected: only intentional refactor changes, no whitespace errors, no `.pnpm-store`, build artifacts, or lock/config changes.

- [x] **Step 7: Request final review**

Use `@requesting-code-review` against the refactor base commit. Require:

- spec compliance review,
- code-quality review,
- explicit verification of dependency direction and stable exports,
- confirmation that route/UI/data behavior is unchanged.

Address verified findings and rerun affected checks.

- [x] **Step 8: Final checkpoint commit if verification changed files**

If formatting or verified review fixes changed files:

```bash
git add -A packages/client/product
git commit -m "chore(product): finalize dashboard feature slices"
```

If the worktree is already clean, do not create an empty commit.
