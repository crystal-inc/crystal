# Workspace Dashboard Navigation and Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recompose the dashboard around shared editor-grade titlebar controls, route-owned topbar titles, hierarchical navigation, static UI-only AI history, and a context-aware UI-only Agent composer.

**Architecture:** `shared/app-shell` owns titlebar-control visuals and the coordinate conversion that keeps nested and overlay right panels at the same viewport gap. The dashboard shell supplies route context to its topbar, feature slices own their data/query containers, and presentational compound components own markup without backend behavior. Dashboard history remains a width-consuming track while the editor inspector remains an overlay.

**Tech Stack:** React 19, TypeScript, TanStack Query, Tailwind CSS v4, Hugeicons through `@repo/ui-kit/icons`, Vitest, Testing Library, Playwright MCP.

---

## File Map

### Shared right-panel composition and geometry

- Modify `packages/client/product/src/shared/app-shell/metrics.ts`
  - Add the derived local track-panel offset from the viewport gap.
- Create `packages/client/product/src/shared/app-shell/hooks/useAppShellRightOverlayPanelController.ts`
  - Own editor overlay defaults in viewport coordinates.
- Create `packages/client/product/src/shared/app-shell/hooks/useAppShellRightTrackPanelController.ts`
  - Own dashboard track defaults in work-surface coordinates.
- Modify `packages/client/product/src/shared/app-shell/components/RightOverlay.tsx`
  - Consume `PanelContext` geometry and position overlay content.
- Modify `packages/client/product/src/shared/app-shell/components/RightTrack.tsx`
  - Consume `PanelContext`, reserve layout width, and position nested content.
- Create `packages/client/product/src/shared/app-shell/components/RightPanelSurface.tsx`
  - Wrap the UI-kit `FloatingContainer` with the global right-panel radius and
    default shadow.
- Create `packages/client/product/src/shared/app-shell/components/RightTrackControls.tsx`
  - Position controls in work-surface coordinates while preserving the global
    viewport gap; callers cannot override the offset.
- Modify `packages/client/product/src/shared/app-shell/index.ts`
  - Expose one `AppShell.RightPanel` compound namespace with `Overlay`, `Track`,
    `Surface`, `Controls`, and `TrackControls`.
- Create `packages/client/product/src/shared/panel/components/Docked.tsx`
  - Retain only the left-panel docked surface.
- Delete `packages/client/product/src/shared/panel/components/Root.tsx`
- Delete `packages/client/product/src/shared/panel/components/Stack.tsx`
- Modify `packages/client/product/src/shared/panel/hooks/usePanelController.ts`
- Modify `packages/client/product/src/shared/panel/context/PanelContext.ts`
- Modify `packages/client/product/src/shared/panel/index.ts`
  - Remove unused floating/glass variants, `Panel.Stack`, `Panel.Root`, and
    `ownGlass`; expose `Panel.Docked`.
- Modify `packages/client/product/src/shared/app-shell/hooks/useAppShellLeftPanelController.ts`
  - Remove the retired `ownGlass` controller option.
- Modify `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
  - Use the shared overlay controller and `AppShell.RightPanel` composition;
    do not style the shared panel toggle locally.
- Modify `packages/client/product/src/features/editor/templates/primary/Inspector.tsx`
  - Render inspector content only; remove `Panel.Stack` and direct
    `FloatingContainer`.
- Modify `packages/client/product/src/features/editor/templates/primary/PropertiesPanel.tsx`
  - Remove stale comments describing retired surface ownership.
- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
  - Use the shared track controller and the same right-panel surface; do not
    style the shared panel toggle locally.
- Modify `packages/client/product/src/shared/app-shell/controls/PanelToggle.tsx`
  - Own the global expanded/collapsed fill, hover, focus, radius, transition,
    icon color, and shadow states; exclude `className` and `style` from callers.
- Modify shared panel/AppShell and editor/dashboard DOM tests
  - Cover the final primitives and real compositions.
- Modify `packages/client/product/__tests__/editor/templates/primary/EditorPanelProvider.dom.test.tsx`
  - Compose `Panel.Docked` instead of the retired root.
- Create `packages/client/product/__tests__/shared/app-shell/RightPanelSurfaceOwnership.architecture.test.ts`
  - Enforce one surface owner and absence of retired APIs.

### Shared titlebar controls and dashboard title

- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceTopBar.tsx`
  - Replace copied arrows with a route title.
- Create `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceTitlebarControls.tsx`
  - Bind shared `AppShell.TitlebarControls` to host navigation.
- Create `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceRouteTitle.tsx`
  - Resolve static route titles and project names.
- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
  - Compose the collapsed titlebar cluster exactly as the editor does.
- Modify `packages/client/product/src/ProductApp.tsx`
  - Pass the typed dashboard route to the topbar.
- Modify `packages/client/product/src/navigation/routes.ts`
  - Export the single reusable `DashboardRoute` type.
- Delete `packages/client/product/src/features/workspace-dashboard/shell/WorkspacePageHeader.tsx`
  - Remove the obsolete body-owned page header.
- Modify `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionPage.tsx`
  - Remove the obsolete `Header` compound member and preserve body spacing.
- Modify all dashboard page files:
  - `agent/AgentPage.tsx`
  - `recent/RecentPage.tsx`
  - `drafts/DraftsPage.tsx`
  - `projects/ProjectsPage.tsx`
  - `projects/ProjectPage.tsx`
  - Remove body-owned route titles and keep page-specific actions/content.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceTopBar.dom.test.tsx`
  - Verify route titles and project resolution.
- Delete `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspacePageHeader.dom.test.tsx`
  - Replace obsolete component coverage.
- Modify affected page DOM tests
  - Verify one topbar `h1` through app integration, not layout classes.
- Modify `packages/client/product/__tests__/ProductApp.dashboard.dom.test.tsx`
  - Verify route integration and topbar `h1` ownership.

### Sidebar

- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceSidebar.tsx`
  - Add profile, split personal/team sections, use shared controls, and add disabled Plugins/Sources rows.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceSidebar.dom.test.tsx`
  - Verify ordering, route behavior, disabled items, active state, and team states.

### AI history

- Create `packages/client/product/src/features/workspace-dashboard/ai-history/historyFixtures.ts`
  - Own exactly two project groups in a 1+2 chat layout and two standalone
    chats.
- Create `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryList.tsx`
  - Present project groups and standalone chats with no query dependency.
- Modify `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryPanel.tsx`
  - Pass the static fixture to the presentational list.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx`
  - Verify the exact 1+2+2 fixture shape and absence of PR controls.

### Agent composer

- Create `packages/client/product/src/features/workspace-dashboard/agent/AgentComposer.tsx`
  - Implement the feature-local compound composer.
- Create `packages/client/product/src/features/workspace-dashboard/agent/AgentProjectOptions.tsx`
  - Own the concrete-team project query and its option states.
- Create `packages/client/product/src/features/workspace-dashboard/agent/agentFixtures.ts`
  - Own temporary source/model/suggestion copy.
- Modify `packages/client/product/src/features/workspace-dashboard/agent/AgentPage.tsx`
  - Query real projects, own local UI state, and compose the new UI.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/agent/AgentPage.dom.test.tsx`
  - Verify selectors, local interactions, suggestions, disabled execution, and no side effects.

### Icons and final verification

- Modify `packages/client/ui-kit/src/icons/index.tsx` only if a required Hugeicons glyph is not already exported.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`
  - Update the explicit shell/feature file inventory after the final structure is known.
- Update draft PR `#67`
  - Push commits and make the title/body describe the final implementation.

## Task 1: Create one global right-panel composition

**Files:**
- Modify/create/delete the shared AppShell and Panel files listed in the File Map
- Modify: `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/Inspector.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
- Modify: `packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
- Modify/rename/delete: `packages/client/product/__tests__/shared/panel/*.dom.test.tsx`
- Modify: `packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx`
- Modify: `packages/client/product/__tests__/shared/app-shell/metrics.test.ts`
- Create: `packages/client/product/__tests__/shared/app-shell/RightPanelSurfaceOwnership.architecture.test.ts`

- [ ] **Step 1: Write failing metric and control-contract tests**

Add:

```ts
expect(RIGHT_TRACK_PANEL_OFFSET + WORK_SURFACE_GUTTER).toBe(
  RIGHT_PANEL_OFFSET,
);
expect(RIGHT_TRACK_PANEL_OFFSET).toBeGreaterThanOrEqual(0);
```

Test that `RightPanel.TrackControls` uses the derived inset without accepting
an `offset` prop. Its props type omits `offset`, and its implementation applies
`RIGHT_TRACK_PANEL_OFFSET` after all caller-supplied style/props so the shared
contract cannot be overridden.

- [ ] **Step 2: Write failing real-composition and migration tests**

Update editor/dashboard integration tests to assert each right landmark
contains exactly one `[data-app-shell-right-panel-surface]` and one resize
handle. Verify overlay versus track behavior through landmark placement and
collapse/resize interactions, not shadow/radius pixel styles.

Create an architecture test which reads:

- `shared/app-shell/components/RightPanelSurface.tsx`;
- `shared/app-shell/index.ts`;
- `features/editor/templates/primary/Layout.tsx`;
- `features/editor/templates/primary/Inspector.tsx`;
- `features/workspace-dashboard/shell/WorkspaceAppShell.tsx`;
- `shared/panel/index.ts`;
- `shared/panel/hooks/usePanelController.ts`.

Assert:

- both real compositions use `AppShell.RightPanel.Surface`;
- only `RightPanelSurface.tsx` imports `FloatingContainer` for right panels;
- `Inspector.tsx` and `WorkspaceAppShell.tsx` contain no `boxShadow`,
  `floating-shadow`, `app-surface-shadow`, radius override, or extra floating
  surface wrapper;
- `Panel.Root`, `Panel.Stack`, and `ownGlass` are absent from production and
  test sources after migration;
- the editor uses `RightPanel.Overlay`, while the dashboard uses
  `RightPanel.Track`.

Extend the ownership test to read `PanelToggle.tsx` plus both real call sites.
Assert that `PanelToggle` omits `className` and `style` from its public props,
while editor and dashboard supply labels only. Add a DOM test for the shared
expanded/collapsed toggle behavior without asserting Tailwind classes or pixel
values. Playwright MCP compares the two real compositions in both states and
verifies equal computed fill, icon color, radius, and shadow behavior.

- [ ] **Step 3: Run focused tests and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/shared/app-shell/metrics.test.ts \
  __tests__/shared/app-shell/AppShell.dom.test.tsx \
  __tests__/shared/app-shell/RightPanelSurfaceOwnership.architecture.test.ts \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL because the compound surface, normalized track inset, and final
panel vocabulary do not exist.

- [ ] **Step 4: Simplify shared Panel to state, resize, and docking**

Create `Panel.Docked` from the docked branch of the current root. It fills its
parent, reads width from `PanelContext`, and owns the flat `bg-app-shell`
surface. Replace both left sidebar usages.

Delete the floating/glass branches, `Panel.Root`, `Panel.Stack`, and the
`ownGlass` option/state. Update Provider, ResizeHandle, Docked, and controller
tests around observable width/collapse/resize behavior. Do not keep aliases.

- [ ] **Step 5: Build the AppShell.RightPanel compound**

Expose:

```ts
AppShell.RightPanel = {
  Overlay,
  Track,
  Surface,
  Controls,
  TrackControls,
} as const;
```

`Surface` composes:

```tsx
<FloatingContainer
  as='div'
  radius={RIGHT_PANEL_MODULE_RADIUS}
  className={cn('flex h-full min-h-0 w-full flex-col', className)}
  {...safeProps}
/>
```

It sets `data-app-shell-right-panel-surface` and does not expose `radius`,
`elevated`, or surface-token overrides.

`Overlay` and `Track` read geometry from `PanelContext`. Overlay positions
against the outer frame; Track reserves `state.width + state.offset`, then
positions its child within the track. Both honor `rightCollapsed`.

- [ ] **Step 6: Add explicit overlay and track controllers**

The overlay hook supplies `RIGHT_PANEL_OFFSET` and `RIGHT_PANEL_TOP`. The track
hook supplies:

```ts
offset: RIGHT_TRACK_PANEL_OFFSET,
topOffset: APP_SHELL_BAR_HEIGHT,
```

Both own the common width/min/max defaults and optional persistence. Neither
controller carries visual-surface flags.

- [ ] **Step 7: Migrate editor and dashboard atomically**

Editor:

```tsx
<AppShell.RightPanel.Overlay aria-label='Inspector'>
  <AppShell.RightPanel.Surface>
    <InspectorContent />
  </AppShell.RightPanel.Surface>
</AppShell.RightPanel.Overlay>
```

`InspectorContent` renders only properties content plus the resize handle.

Dashboard:

```tsx
<AppShell.RightPanel.Track aria-label='AI history'>
  <AppShell.RightPanel.Surface>
    <AiHistoryPanel />
    <Panel.ResizeHandle />
  </AppShell.RightPanel.Surface>
</AppShell.RightPanel.Track>
```

Use `RightPanel.TrackControls` on the dashboard and `RightPanel.Controls` in
the editor. No feature passes panel width, offset, top offset, radius, shadow,
surface background, toggle background, toggle shadow, `className`, or `style`.
`AppShell.PanelToggle` owns its expanded and collapsed visual states.

- [ ] **Step 8: Run the full focused migration suite and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/shared/panel \
  __tests__/shared/app-shell \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/editor/templates/primary/Inspector.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  --maxWorkers=1
```

Expected: PASS and the architecture test reports no retired API.

- [ ] **Step 9: Commit**

```bash
git add packages/client/product/src/shared/panel \
  packages/client/product/src/shared/app-shell \
  packages/client/product/src/features/editor/templates/primary \
  packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx \
  packages/client/product/__tests__/shared/panel \
  packages/client/product/__tests__/shared/app-shell \
  packages/client/product/__tests__/editor/templates/primary \
  packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx
git commit -m "refactor(product): unify right panel composition"
```

## Task 2: Recompose titlebar controls and route title

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceTitlebarControls.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceRouteTitle.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceTopBar.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `packages/client/product/src/navigation/routes.ts`
- Modify: `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionPage.tsx`
- Delete: `packages/client/product/src/features/workspace-dashboard/shell/WorkspacePageHeader.tsx`
- Modify: all five dashboard route pages
- Modify/delete: corresponding dashboard DOM tests
- Modify: `packages/client/product/__tests__/ProductApp.dashboard.dom.test.tsx`

- [ ] **Step 1: Rewrite topbar tests around behavior**

Cover:

- `Agent`, `Recent`, `Drafts`, and `Projects` as the sole `h1`;
- a real project name on a project route;
- `Project` while project data is unavailable;
- no Back/Forward buttons inside the dashboard topbar itself.

Update app-level page tests to expect the route title in
`Workspace titlebar`, while page content keeps its region/list semantics.
Remove tests that assert `WorkspacePageHeader` classes or position.

- [ ] **Step 2: Write shared-control composition tests**

Update sidebar/shell tests to verify:

- expanded dashboard exposes Hide sidebar, Back, and Forward in one
  `Window navigation` toolbar;
- clicking Back/Forward invokes the injected host actions;
- collapsed shell exposes the same accessible controls;
- the controls are the shared component contract, not duplicated icon markup.

- [ ] **Step 3: Run focused tests and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/ProductApp.dashboard.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceTopBar.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceSidebar.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/agent/AgentPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/recent/RecentPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/drafts/DraftsPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectsPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectPage.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL against the old body-title/copied-arrow structure.

- [ ] **Step 4: Add route-aware title components**

`WorkspaceTopBar` receives the typed `DashboardRoute` and renders:

```tsx
<AppShell.TopBar aria-label='Workspace titlebar'>
  <WorkspaceRouteTitle route={route} />
</AppShell.TopBar>
```

Use an explicit project-title component for the project route so hooks are
called unconditionally within their owning component. Static route titles need
no catalog query.

Export `DashboardRoute` once from `navigation/routes.ts`:

```ts
export type DashboardRoute = Extract<
  Route,
  { screen: 'agent' | 'recent' | 'drafts' | 'projects' | 'project' }
>;
```

Remove the private duplicate from `ProductApp.tsx`.

- [ ] **Step 5: Add the dashboard navigation-control adapter**

The thin adapter reads `back` and `forward` from `useNavigation()` and composes:

```tsx
<AppShell.TitlebarControls
  back={back}
  forward={forward}
  style={{ position }}
/>
```

Use it inside the expanded sidebar and from `WorkspaceAppShell` when collapsed,
matching the editor's explicit expanded/fixed composition.

- [ ] **Step 6: Remove body-owned page headers**

Delete `WorkspacePageHeader`. Remove `CollectionPage.Header`. Remove all route
title headings and the project breadcrumb from body content. Keep toolbars,
actions, loading/error content, and collection landmarks intact. Give page
bodies appropriate `aria-label` values without creating a second `h1`.

- [ ] **Step 7: Run focused tests and verify GREEN**

Run the same exact command from Step 3. Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/client/product/src/ProductApp.tsx \
  packages/client/product/src/navigation/routes.ts \
  packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard \
  packages/client/product/__tests__/ProductApp.dashboard.dom.test.tsx
git commit -m "refactor(product): compose dashboard route title in shell"
```

## Task 3: Rebuild the dashboard sidebar hierarchy

**Files:**
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceSidebar.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceSidebar.dom.test.tsx`

- [ ] **Step 1: Write failing semantic and interaction tests**

Verify document order:

```ts
['Default', 'Recent', 'Agent', 'Plugins', "Default's Team", 'Drafts', 'Projects', 'Sources']
```

Also verify:

- real links and typed navigation for implemented routes;
- Plugins and Sources are not links and expose disabled semantics;
- Agent remains active at `/`;
- project detail marks Projects active;
- team loading/error/retry still works without hiding personal navigation.

- [ ] **Step 2: Run the sidebar test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/shell/WorkspaceSidebar.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL because order and disabled rows differ.

- [ ] **Step 3: Implement focused sidebar pieces**

Keep small internal components:

- `ProfileRow`;
- `NavigationLink`;
- `UnavailableNavigationItem`;
- `TeamSection`.

Use exported UI-kit icons only. Keep the placeholder profile name isolated from
the catalog. Use the queried team only for the team heading.

- [ ] **Step 4: Run the sidebar test and verify GREEN**

Run the same focused command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product/src/features/workspace-dashboard/shell/WorkspaceSidebar.tsx \
  packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceSidebar.dom.test.tsx
git commit -m "feat(product): organize dashboard navigation hierarchy"
```

## Task 4: Build static AI history

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/ai-history/historyFixtures.ts`
- Create: `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryList.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryPanel.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx`

- [ ] **Step 1: Write failing history tests**

- the `Projects` and `Chats` section labels;
- exactly two static project groups;
- one nested chat under the first project and two under the second;
- exactly two static standalone chats;
- no button or label describing PR/branch actions.

Tests assert named lists and text, not row backgrounds or indentation classes.
An architecture/import-boundary assertion verifies that the AI-history slice
does not import `@/features/workspace-catalog`, `useCurrentTeam`, or
`useProjects`.

- [ ] **Step 2: Run the history test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL against the flat two-item history.

- [ ] **Step 3: Add fixtures and presentational list**

Fixtures contain the temporary project groups and standalone chat titles.
`AiHistoryList` accepts:

```ts
interface AiHistoryProject {
  id: string;
  name: string;
  chats: readonly string[];
}
```

It renders semantic named lists and UI-only buttons/rows.

- [ ] **Step 4: Wire the static container**

`AiHistoryPanel` passes the static fixture directly to `AiHistoryList`. It does
not read the workspace catalog; the fixture remains replaceable by a future
chat-history repository.

- [ ] **Step 5: Run the history and shell tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  --maxWorkers=1
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/client/product/src/features/workspace-dashboard/ai-history \
  packages/client/product/__tests__/features/workspace-dashboard/ai-history
git commit -m "feat(product): add static AI history fixture"
```

## Task 5: Build the context-aware Agent composer

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/agent/AgentComposer.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/agent/AgentProjectOptions.tsx`
- Create: `packages/client/product/src/features/workspace-dashboard/agent/agentFixtures.ts`
- Modify: `packages/client/product/src/features/workspace-dashboard/agent/AgentPage.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/agent/AgentPage.dom.test.tsx`
- Modify: `packages/client/ui-kit/src/icons/index.tsx` only if necessary

- [ ] **Step 1: Rewrite Agent tests around user-visible behavior**

Verify:

- broad `What can I help you with?` heading;
- prompt named `Ask Glaze`;
- destination options include Drafts and real projects;
- source options are visible and locally selectable;
- selection changes stay local;
- add action is exposed as a named button;
- Auto-approve is exposed as an explicit UI-only affordance;
- the model label and its chevron are present without a lightning icon;
- attachment is exposed as a named button;
- three broad suggestion buttons populate the prompt;
- no lightning icon/label exists next to the model;
- submit remains disabled;
- selecting/changing UI causes no fetch, catalog mutation, navigation, or
  storage write.

Delete assertions about `flex-col`, `my-auto`, `py-6`, focus-ring classes, and
other incidental styles.

- [ ] **Step 2: Run the Agent test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/features/workspace-dashboard/agent/AgentPage.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL against the old design-only composer.

- [ ] **Step 3: Create the compound component**

Export:

```ts
export const AgentComposer = {
  Root,
  ContextBar,
  Input,
  Actions,
} as const;
```

Use children composition. Do not add `show*` props. Use native/select or
existing UI-kit primitives with accessible labels.

- [ ] **Step 4: Compose AgentPage with real projects**

Read the current team in `AgentPage`. Compose
`AgentProjectOptions teamId={currentTeam.data.id}` only after the team query has
resolved. That child calls `useProjects(teamId)` unconditionally within its own
component and renders:

- pending: disabled `Loading projects…` option;
- error: disabled `Projects unavailable` option;
- success: real non-trashed project options.

`Drafts` remains available independently of team/project query state. Keep
prompt, destination, and source selection in local `useState`. The page does
not create new query keys, mutations, persistence, or requests.

Use the approved structure:

- raised context bar;
- main textarea surface;
- bottom actions containing Add, Auto-approve, model + chevron, Attach, and
  disabled Submit, with no lightning icon;
- three app-wide suggestion cards.

- [ ] **Step 5: Run Agent tests and verify GREEN**

Run the same focused command. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/client/product/src/features/workspace-dashboard/agent \
  packages/client/product/__tests__/features/workspace-dashboard/agent \
  packages/client/ui-kit/src/icons/index.tsx
git commit -m "feat(product): add context-aware Agent composer"
```

## Task 6: Architecture, visual verification, and PR

**Files:**
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/architecture/featureSlices.architecture.test.ts`
- Modify: draft PR metadata through GitHub CLI

- [ ] **Step 1: Update architecture inventory**

Teach the existing architecture test the final focused files. Preserve its
feature-boundary rules: query hooks stay in catalog or feature query folders,
presentational history/composer files do not import catalog persistence, and
tests remain only under root `__tests__`.

- [ ] **Step 2: Run the full product test suite**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit --maxWorkers=1
```

Expected: all product tests PASS.

- [ ] **Step 3: Run static verification**

Run in parallel:

```bash
corepack pnpm --filter @repo/product check-types
corepack pnpm --filter @repo/product lint
corepack pnpm --filter web build
git diff --check
```

Expected: PASS, with only documented pre-existing warnings.

- [ ] **Step 4: Verify visually with Playwright MCP**

At desktop and narrow viewport widths, inspect:

- Agent, Recent, Drafts, Projects, and a project detail;
- expanded/collapsed/resized left panel;
- expanded/collapsed AI history;
- dashboard content reflow;
- editor overlay behavior;
- equal dashboard/editor right and bottom panel gaps;
- dashboard track-control and panel right edges aligned with the corresponding
  editor control/panel edges;
- equal dashboard/editor floating-panel shadow and radius treatment;
- Agent selectors, suggestions, and composer controls.

Do not add or run a new E2E test suite. Record screenshots only as temporary
verification evidence.

- [ ] **Step 5: Dispatch final review subagent**

Ask one fresh reviewer to inspect the full branch diff for:

- spec compliance;
- component/data boundaries;
- accessibility;
- React composition and performance;
- test value;
- accidental migration/compatibility code.

Fix important findings, rerun affected verification, and repeat review if
needed.

- [ ] **Step 6: Commit final corrections**

```bash
git add packages/client/product
git commit -m "test(product): verify dashboard navigation experience"
```

Skip an empty commit if no correction was necessary.

- [ ] **Step 7: Push and update draft PR**

Push the branch and update draft PR `#67` so its title/body describe the final
dashboard shell, catalog-backed workspace organization, AI history, and Agent
UI. The description must present the final state and must not say that the work
is unfinished.
