# Workspace Dashboard Feature Slices Design

**Date:** 2026-07-29
**Status:** Approved for specification

## Context

The workspace dashboard is already isolated from the editor as a product feature, but its internal structure mixes route ownership with technical layers:

```text
workspace-dashboard/
├── actions/
├── agent/
├── ai-history/
├── collections/
├── dialogs/
├── pages/
└── shell/
```

This works at the current size, but `pages/`, `dialogs/`, and `collections/` are generic buckets. As individual dashboard areas grow, their files would become harder to discover and changes would span unrelated folders.

## Goal

Refactor `workspace-dashboard` into hybrid vertical slices:

- each route-level product area owns its page orchestration and private UI,
- reusable dashboard capabilities remain shared between those slices,
- the move changes file ownership and import boundaries only,
- routing, UI, persistence, queries, mutations, accessibility, and behavior remain unchanged.

## Target Structure

```text
workspace-dashboard/
├── shell/
│   ├── WorkspaceAppShell.tsx
│   ├── WorkspaceSidebar.tsx
│   └── WorkspaceTopBar.tsx
├── agent/
│   └── AgentPage.tsx
├── recent/
│   └── RecentPage.tsx
├── drafts/
│   └── DraftsPage.tsx
├── projects/
│   ├── ProjectsPage.tsx
│   ├── ProjectPage.tsx
│   ├── ProjectGrid.tsx
│   ├── ProjectCard.tsx
│   └── CreateProjectDialog.tsx
├── workspace-collection/
│   ├── CollectionPage.tsx
│   ├── CollectionEmpty.tsx
│   ├── CollectionError.tsx
│   ├── CollectionLoading.tsx
│   ├── WorkspaceGrid.tsx
│   └── WorkspaceCard.tsx
├── workspace-actions/
│   ├── WorkspaceActionsMenu.tsx
│   ├── RenameWorkspaceDialog.tsx
│   └── MoveWorkspaceDialog.tsx
├── ai-history/
│   └── AiHistoryPanel.tsx
└── index.ts
```

## Ownership Rules

### Route slices

`agent`, `recent`, `drafts`, and `projects` are route-level product slices.

- They may compose public capabilities from `workspace-collection`, `workspace-actions`, `ai-history`, and `shell`.
- They own route-specific queries, copy, breadcrumbs, toolbar composition, and empty-state decisions.
- They must not duplicate shared cards, collection states, or workspace organization actions.

`ProjectPage`, `ProjectsPage`, project entity cards, and project creation stay together in `projects` because they operate on the same Project concept. Project cards remain distinct from Workspace cards.

### Shared dashboard capabilities

`workspace-collection` is a dashboard capability, not a route. It owns the reusable collection compound components used by Recent, Drafts, and Project detail.

`workspace-actions` owns organization actions shared by Workspace cards across multiple route slices. Its dialogs stay with the action capability instead of in a generic `dialogs` directory.

`shell` owns dashboard geometry and navigation chrome. `ai-history` owns the reusable right-track content.

### External boundaries

- Route slices access catalog data through the public `workspace-catalog` feature API.
- Dashboard slices use public import capabilities from `figma-import` and `web-import`.
- Dashboard code does not import editor internals.
- Shared product primitives remain in `src/shared`; dashboard-specific reuse remains inside `workspace-dashboard`.
- `ProductApp` remains the composition root and imports route entrypoints through `workspace-dashboard/index.ts`.

## Public API

`workspace-dashboard/index.ts` remains the only public product-level entrypoint for dashboard route components, shell composition, and dashboard capabilities. The refactor preserves the complete current export surface:

```text
AgentPage
AiHistoryPanel
WorkspaceActionsMenu
WorkspaceActionSurface
CollectionEmpty
CollectionError
CollectionLoading
CollectionPage
ProjectCard
ProjectGrid
WorkspaceCard
WorkspaceGrid
DraftsPage
ProjectPage
ProjectsPage
RecentPage
WorkspaceAppShell
WorkspaceSidebar
WorkspaceTopBar
```

Only their internal paths change. Removing or renaming an export is outside this refactor.

Internal slices use direct relative imports within `workspace-dashboard`. They do not import the feature's root barrel from inside the feature and do not create a barrel file per folder unless a real external consumer needs one. This avoids circular dependencies and hides private implementation details.

Dependency direction is:

```text
ProductApp
  → route slices + shell

route slices
  → workspace-collection
  → workspace-actions where route-level orchestration needs it
  → workspace-catalog public API
  → figma-import public API
  → web-import public API

workspace-collection
  → workspace-actions
  → workspace-catalog public API
  → product shared primitives

workspace-actions
  → workspace-catalog public API
  → product shared primitives

shell
  → ai-history
  → product shared app-shell/panel primitives

ai-history
  → product shared primitives
```

These edges are one-way:

- `WorkspaceCard` may compose `WorkspaceActionsMenu`.
- `WorkspaceAppShell` may compose `AiHistoryPanel`.
- `workspace-actions` must not import `workspace-collection`.
- `ai-history` must not import `shell`.
- shared capabilities must not import route slices.
- route slices must not import another route slice.
- internal code must not import `workspace-dashboard/index.ts`.

The architecture test enforces the allowed dependency matrix, rejects reverse edges and internal root-barrel imports, and fails on dependency cycles.

`web-import` receives a public `index.ts` exporting `ImportFromWebButton`. Drafts and Project stop deep-importing `web-import/ui/ImportFromWebButton`. This is an import-boundary cleanup only; the web import implementation and behavior do not change.

## Migration Strategy

1. Add an architecture test that defines the allowed slice structure in both production and dashboard-test trees. It catches reintroduction of generic `pages`, `dialogs`, `collections`, or `actions` buckets, enforces the dependency matrix, rejects internal root-barrel imports, and detects cycles.
2. Move one ownership group at a time with history-preserving file moves where practical:
   - project entity files,
   - Recent and Drafts pages,
   - shared Workspace collection files,
   - shared Workspace action files.
3. Add `web-import/index.ts` and replace dashboard deep imports with its public export.
4. Update imports after each group.
5. Preserve every existing `workspace-dashboard/index.ts` export listed above.
6. Move tests into matching ownership folders without rewriting behavior:
   - `collections/DraftsActions.dom.test.tsx` → `drafts/DraftsActions.dom.test.tsx`,
   - root `WorkspaceActions.dom.test.tsx` → `workspace-actions/WorkspaceActions.dom.test.tsx`,
   - split `collections/CollectionPages.dom.test.tsx` into:
     - `workspace-collection/WorkspaceCard.dom.test.tsx` for card/capability contracts,
     - `recent/RecentPage.dom.test.tsx` for Recent orchestration,
     - `drafts/DraftsPage.dom.test.tsx` for Drafts orchestration,
   - keep Project page/card/parity tests in `projects`,
   - keep shell and AI history tests with their existing owners,
   - move the legacy picker architecture test under `architecture/`.
7. Delete the empty generic source and test directories and prove no old paths remain.

## Testing

This is a behavior-preserving refactor. Verification must include:

- an architecture test that fails on the old generic source or test layout, forbidden dependency directions, internal barrel imports, and slice cycles,
- all workspace-dashboard DOM tests,
- ProductApp routing tests,
- workspace catalog tests affected by moved imports,
- editor shell regression tests to prove no cross-feature boundary changed,
- product typecheck and lint,
- platform-boundary and production-bundle checks,
- `rg` proof that old workspace-dashboard paths no longer exist,
- `git diff --check`.

Tests should continue importing public route entrypoints through the feature API when testing product composition. Tests for private capability behavior may import the owning slice directly.

## Non-goals

- changing `/` to `/agent`,
- adding the public landing page,
- changing visual design or spacing,
- changing TanStack Query behavior,
- changing catalog persistence or Y.Doc ownership,
- changing Workspace, Project, Draft, or Recent semantics,
- adding new functionality,
- creating one fully isolated implementation per sidebar tab.
