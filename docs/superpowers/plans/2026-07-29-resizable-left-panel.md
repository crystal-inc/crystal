# Resizable Left Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every composed AppShell left panel resizable from 180 px to 400 px while keeping editor canvas compensation editor-local.

**Architecture:** `shared/panel` continues to own resize mechanics and persistence. `useAppShellLeftPanelController` owns the shared left-side geometry, while `AppShell.LeftPanel` composes the default handle and derives width from its surrounding `Panel.Provider`; dashboard and editor inject only their own persistence. `CanvasShellFrame` remains unchanged and observes the editor layout after a sidebar resize.

**Tech Stack:** React 19 compound components, TypeScript, Vitest, Testing Library, local storage adapters, Playwright MCP.

---

## File Map

- Modify `packages/client/product/src/shared/app-shell/metrics.ts`
  - Export the shared left-panel minimum and maximum widths.
- Modify `packages/client/product/src/shared/app-shell/components/LeftPanel.tsx`
  - Read panel width from `Panel.Provider` and mount one default resize handle.
- Create `packages/client/product/src/shared/app-shell/hooks/useAppShellLeftPanelController.ts`
  - Configure the single left-side controller default used by every AppShell.
- Modify `packages/client/product/src/shared/app-shell/index.ts`
  - Export the shared left-panel controller.
- Modify `packages/client/product/src/shared/app-shell/storage/keys.ts`
  - Add the dashboard left-width persistence key.
- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
  - Enable the shared range and persist dashboard width.
- Modify `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
  - Use the shared range and remove duplicated left-panel wiring.
- Modify `packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx`
  - Cover the shared left-panel composition contract.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
  - Cover dashboard resize, limits, collapse restoration, and persistence.
- Modify `packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx`
  - Cover the single editor handle and shared limits.

### Task 1: Define the shared left-panel composition

**Files:**
- Modify: `packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx`
- Modify: `packages/client/product/src/shared/app-shell/metrics.ts`
- Modify: `packages/client/product/src/shared/app-shell/components/LeftPanel.tsx`
- Create: `packages/client/product/src/shared/app-shell/hooks/useAppShellLeftPanelController.ts`
- Modify: `packages/client/product/src/shared/app-shell/index.ts`

- [ ] **Step 1: Write the failing AppShell test**

Add a test-only controller composition using real shared code:

```tsx
function ResizableLeftPanel({ children }: { children: ReactNode }) {
  const panel = useAppShellLeftPanelController();

  return (
    <Panel.Provider {...panel}>
      <AppShell.LeftPanel>{children}</AppShell.LeftPanel>
    </Panel.Provider>
  );
}
```

Use it wherever the AppShell DOM tests render `AppShell.LeftPanel`. Assert the
expanded panel has exactly one `separator` named `Resize panel`, that its
`aria-valuemin`, `aria-valuemax`, and `aria-valuenow` are `180`, `400`, and
`240`, and that pressing `End` changes both the panel width and
`aria-valuenow` to `400`.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom __tests__/shared/app-shell/AppShell.dom.test.tsx --maxWorkers=1
```

Expected: FAIL because `SIDEBAR_MIN_WIDTH` and `SIDEBAR_MAX_WIDTH` do not exist
and `AppShell.LeftPanel` does not mount a resize handle or derive controller
width.

- [ ] **Step 3: Implement the minimal shared contract**

In `metrics.ts`, add:

```ts
export const SIDEBAR_WIDTH = 240;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 400;
```

In `LeftPanel.tsx`:

- remove the public `width` prop;
- read `state.width` from `usePanelContext()`;
- add `relative pointer-events-auto` to the aside layout classes so the
  default handle remains interactive inside the editor's pointer-transparent
  content boundary;
- while expanded, render both `children` and one `PanelResizeHandle`;
- while collapsed, render neither content nor handle;
- keep collapse visibility owned by `useAppShellContext()`.

The expanded body is equivalent to:

```tsx
{leftCollapsed ? null : (
  <>
    {children}
    <PanelResizeHandle />
  </>
)}
```

Add `useAppShellLeftPanelController({ persistence? })`, which delegates to
`usePanelController` with side `left`, default 240 px, limits 180–400 px,
offset zero, and an opaque docked surface. Export it from the AppShell barrel.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run the command from Step 2.

Expected: all AppShell DOM tests PASS.

- [ ] **Step 5: Commit the shared primitive**

```bash
git add packages/client/product/src/shared/app-shell/metrics.ts \
  packages/client/product/src/shared/app-shell/components/LeftPanel.tsx \
  packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx
git commit -m "feat(product): make left app panel resizable"
```

### Task 2: Enable resize on the workspace dashboard

**Files:**
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
- Modify: `packages/client/product/src/shared/app-shell/storage/keys.ts`
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`

- [ ] **Step 1: Write failing dashboard behavior tests**

Add a test which:

1. renders `DashboardShell`;
2. gets the separator scoped to `Workspace navigation`;
3. presses `Home` and expects the left landmark width to be `180px`;
4. presses `End` and expects width `400px`;
5. waits for debounced persistence and expects:

```ts
localStorage.getItem(
  `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceLeftWidth}`,
)
```

to equal `'400'`;
6. collapses and reopens the sidebar and still expects `400px`.

Keep existing right-panel tests scoped with `within(right)` so the new left
separator cannot make a test ambiguous.

- [ ] **Step 2: Run the dashboard test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx --maxWorkers=1
```

Expected: FAIL because the left controller is fixed at 240 px, has no width key,
and the dashboard shell does not receive the shared handle yet.

- [ ] **Step 3: Implement dashboard configuration**

Add this key:

```ts
workspaceLeftWidth: 'workspace:left:width',
```

Configure the dashboard left controller with:

```ts
const leftPanel = useAppShellLeftPanelController({
  persistence: {
    ...DASHBOARD_PANEL_PERSISTENCE,
    widthKey: APP_SHELL_STORAGE_KEYS.workspaceLeftWidth,
    collapsedKey: APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed,
  },
});
```

Remove the redundant `width={leftPanel.state.width}` prop from
`AppShell.LeftPanel`. Do not add a local resize handle; the AppShell composition
owns it.

- [ ] **Step 4: Run dashboard and shared tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  __tests__/shared/app-shell/AppShell.dom.test.tsx \
  --maxWorkers=1
```

Expected: both files PASS.

- [ ] **Step 5: Commit dashboard integration**

```bash
git add packages/client/product/src/shared/app-shell/storage/keys.ts \
  packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx \
  packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx
git commit -m "feat(product): resize dashboard navigation"
```

### Task 3: Move the editor onto the default AppShell behavior

**Files:**
- Modify: `packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/Layout.tsx`

- [ ] **Step 1: Write the failing editor integration test**

Add a test that renders `PrimaryLayout`, scopes to the `Sidebar` complementary
landmark, and asserts:

```ts
const handles = within(sidebar).getAllByRole('separator', {
  name: 'Resize panel',
});
expect(handles).toHaveLength(1);
expect(handles[0]?.getAttribute('aria-valuemin')).toBe('180');
expect(handles[0]?.getAttribute('aria-valuemax')).toBe('400');
```

Press `End`, verify the sidebar width becomes `400px`, collapse and reopen it,
and verify the `400px` width is retained. In a separate assertion, dispatch a
pointer down/move/up sequence on the same handle and verify that dragging right
increases the sidebar width; this protects the editor's pointer-events boundary.

- [ ] **Step 2: Run the editor test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx --maxWorkers=1
```

Expected: FAIL because the editor still uses 200–600 px and its explicit
`Panel.ResizeHandle` would duplicate the new AppShell default.

- [ ] **Step 3: Implement the editor adapter**

In `Layout.tsx`:

- replace the editor-local left controller configuration with
  `useAppShellLeftPanelController({ persistence })`;
- remove `width={sidebarPanel.state.width}` from `AppShell.LeftPanel`;
- remove the explicit left `Panel.ResizeHandle`;
- leave inspector limits and handle unchanged;
- leave `CanvasShellFrame` unchanged.

- [ ] **Step 4: Run editor geometry tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/editor/templates/primary/CanvasShellFrame.dom.test.tsx \
  --maxWorkers=1
```

Expected: both files PASS, including existing visible-rect tests.

- [ ] **Step 5: Commit editor integration**

```bash
git add packages/client/product/src/features/editor/templates/primary/Layout.tsx \
  packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx
git commit -m "refactor(product): share editor sidebar resize"
```

### Task 4: Verify the complete UI change and finish the existing fixes

**Files:**
- Verify all files above.
- Include the already prepared right-track and editor preload-background fixes
  in the final feature commit if they are still uncommitted.

- [ ] **Step 1: Run automated verification**

Run:

```bash
corepack pnpm --filter @repo/product check-types
corepack pnpm --filter web check-types
corepack pnpm --filter @repo/product lint
corepack pnpm --filter web lint
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/shared/app-shell/AppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/editor/templates/primary/CanvasShellFrame.dom.test.tsx \
  --maxWorkers=1
corepack pnpm --filter web test -- \
  __tests__/editor/ui/editor/components/CanvasRoot.dom.test.tsx \
  --maxWorkers=1
git diff --check
```

Expected: type checks, focused tests, and lint exit zero. Existing unrelated
lint warnings are reported but no new error is introduced.

- [ ] **Step 2: Verify with Playwright MCP**

Start a temporary Vite dev server on a free port and use the in-app browser MCP,
not the repository E2E suite.

On `/projects`:

- open AI history and confirm its track starts below the 42 px titlebar;
- drag the workspace navigation separator to an intermediate width;
- use keyboard `Home` and `End` and confirm 180 px and 400 px;
- collapse and reopen the left panel and confirm the width is restored;
- confirm main content reflows and remains centered in available space.

In an editor workspace:

- confirm there is one left resize separator;
- resize to 400 px;
- confirm the visible canvas region adjusts without moving the full-window
  renderer layer;
- confirm the canvas root background is `rgb(252, 252, 252)`;
- confirm browser console errors are empty.

- [ ] **Step 3: Commit any remaining implementation changes**

Use a scoped conventional commit describing the remaining right-track and
preload-background fixes without mixing documentation-only changes.

- [ ] **Step 4: Push the branch and update the existing draft PR**

```bash
git push origin codex/workspace-dashboard-plan
```

Confirm the draft PR contains the spec, implementation, tests, and all commits.
