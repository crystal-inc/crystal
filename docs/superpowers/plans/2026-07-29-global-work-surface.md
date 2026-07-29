# Global Work Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give dashboard and editor one globally named AppShell bar rhythm and one shared floating work-surface frame, with no editor/canvas legacy vocabulary or compatibility code left behind.

**Architecture:** `shared/app-shell` owns global metrics, opaque app chrome tokens, and `AppShell.WorkSurfaceFrame`. Dashboard pages own their composed page headers, while editor `Layout` composes the same frame and injects only an editor-local ref from `usePublishCanvasViewportRect`; the hook measures the shared surface box but renders no UI. The migration is atomic: every callsite and test moves to the new architecture, then obsolete files and names are deleted.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4 theme tokens, Vitest, Testing Library, ResizeObserver, Playwright MCP.

---

## File Map

### Global vocabulary

- Modify `packages/client/product/src/shared/app-shell/metrics.ts`
  - Replace titlebar/canvas/inspector vocabulary with global AppShell names and formulas.
- Modify `packages/client/product/src/shared/app-shell/components/Frame.tsx`
  - Publish `--app-shell-bar-height` from the single TypeScript metric for CSS consumers.
- Modify `packages/client/product/src/features/editor/ui/editor/components/TopBar.tsx`
  - Remove the feature-local `h-[42px]` duplicate and consume the shared metric.
- Modify `packages/client/product/src/features/editor/templates/primary/shell/TitlebarDragRegion.tsx`
  - Replace the hardcoded macOS inset with a class consuming the frame-owned height.
- Delete `packages/client/product/src/features/editor/templates/primary/shell/metrics.ts`
  - Remove the editor compatibility re-export layer.
- Modify `packages/client/product/src/styles/index.css`
  - Replace the complete `editor-*` opaque chrome family with `app-*`.
- Modify all production and test callsites reported by:

```bash
rg -l "editor-(shell|surface|control|control-hover|row-hover|inverted|ink|label-muted|toolbar-active)|CANVAS_(CORNER_RADIUS|GUTTER)|INSPECTOR_(WIDTH|OFFSET|MODULE_RADIUS|CONTROLS_TOP|TOP_OFFSET)|TITLEBAR_HEIGHT" \
  packages/client/product/src packages/client/product/__tests__
```

  - Use only the final global names; introduce no aliases.
- Modify `packages/client/product/__tests__/shared/app-shell/metrics.test.ts`
  - Assert the final metric API and derived geometry.
- Create `packages/client/product/__tests__/shared/app-shell/AppShellVocabulary.test.ts`
  - Enforce absence of retired names across production and test sources.

### Shared work-surface frame

- Create `packages/client/product/src/shared/app-shell/components/WorkSurfaceFrame.tsx`
  - Own the shared inner surface box, gutter strips, inverse corner masks, radius, shadow, and pointer-event boundary.
- Modify `packages/client/product/src/shared/app-shell/index.ts`
  - Export the frame as `AppShell.WorkSurfaceFrame`.
- Create `packages/client/product/__tests__/shared/app-shell/WorkSurfaceFrame.dom.test.tsx`
  - Verify geometry, composition, decorations, refs, and pointer behavior.

### Editor integration

- Create `packages/client/product/src/features/editor/templates/primary/shell/usePublishCanvasViewportRect.ts`
  - Observe a supplied shared-frame surface ref and publish/clear the visible renderer rect.
- Create `packages/client/product/__tests__/editor/templates/primary/usePublishCanvasViewportRect.dom.test.tsx`
  - Verify publish, resize, move, and teardown behavior through real store state.
- Modify `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
  - Compose `AppShell.WorkSurfaceFrame` directly and use the measurement hook.
- Delete `packages/client/product/src/features/editor/templates/primary/shell/CanvasShellFrame.tsx`
  - Remove the editor-owned visual frame.
- Delete `packages/client/product/__tests__/editor/templates/primary/CanvasShellFrame.dom.test.tsx`
  - Move visual assertions to the shared-frame suite.
- Modify `packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx`
  - Verify the editor composes the shared frame and preserves renderer/panel behavior.

### Dashboard page header and shell

- Create `packages/client/product/src/features/workspace-dashboard/shell/WorkspacePageHeader.tsx`
  - Render a composed page title/header at the global AppShell bar height.
- Modify `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionPage.tsx`
  - Reuse the page header and preserve collection toolbar/content spacing below it.
- Modify:
  - `packages/client/product/src/features/workspace-dashboard/agent/AgentPage.tsx`
  - `packages/client/product/src/features/workspace-dashboard/recent/RecentPage.tsx`
  - `packages/client/product/src/features/workspace-dashboard/drafts/DraftsPage.tsx`
  - `packages/client/product/src/features/workspace-dashboard/projects/ProjectsPage.tsx`
  - `packages/client/product/src/features/workspace-dashboard/projects/ProjectPage.tsx`
  - Keep one route-owned `h1`, preserve the project breadcrumb, and make the Agent prompt an `h2`.
- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
  - Place main DOM content in the shared frame, keep right controls in the second bar, and start AI history at `2H`.
- Modify `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryPanel.tsx`
  - Keep `AI history` inside the floating panel.
- Modify:
  - `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
  - `packages/client/product/__tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx`
  - Dashboard geometry, landmarks, headings, collapse, and editor-control absence.
- Create `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspacePageHeader.dom.test.tsx`
  - Verify composed title/breadcrumb behavior and shared height.

## Task 1: Replace the shared vocabulary atomically

**Files:**
- Modify: `packages/client/product/__tests__/shared/app-shell/metrics.test.ts`
- Create: `packages/client/product/__tests__/shared/app-shell/AppShellVocabulary.test.ts`
- Modify: `packages/client/product/src/shared/app-shell/metrics.ts`
- Modify: `packages/client/product/src/styles/index.css`
- Delete: `packages/client/product/src/features/editor/templates/primary/shell/metrics.ts`
- Modify: every production/test callsite returned by the File Map `rg` command

- [ ] **Step 1: Write the failing metric API test**

Replace the old mirrored editor/AppShell assertions with direct final API
assertions:

```ts
import * as metrics from '@/shared/app-shell/metrics';

expect(metrics.APP_SHELL_BAR_HEIGHT).toBe(42);
expect(metrics.WORK_SURFACE_GUTTER).toBe(6);
expect(metrics.WORK_SURFACE_CORNER_RADIUS).toBe(16);
expect(metrics.RIGHT_PANEL_WIDTH).toBe(264);
expect(metrics.RIGHT_PANEL_OFFSET).toBe(12);
expect(metrics.RIGHT_PANEL_MODULE_RADIUS).toBe(10);
expect(metrics.RIGHT_CONTROLS_TOP).toBe(
  metrics.APP_SHELL_BAR_HEIGHT +
    (metrics.APP_SHELL_BAR_HEIGHT - metrics.CONTROL_HEIGHT) / 2,
);
expect(metrics.RIGHT_PANEL_TOP).toBe(metrics.APP_SHELL_BAR_HEIGHT * 2);
```

Assert the old export keys are absent from `metrics`.

- [ ] **Step 2: Write the failing vocabulary architecture test**

Create a Node-environment test which recursively reads `.ts`, `.tsx`, and
`index.css` below `src`, plus `.ts`/`.tsx` below `__tests__`. Build retired
strings from fragments so the guard does not match its own source:

```ts
const retired = [
  ['editor', 'shell'].join('-'),
  ['editor', 'surface'].join('-'),
  ['editor', 'control'].join('-'),
  ['editor', 'control-hover'].join('-'),
  ['editor', 'row-hover'].join('-'),
  ['editor', 'inverted'].join('-'),
  ['editor', 'ink'].join('-'),
  ['editor', 'label-muted'].join('-'),
  ['editor', 'toolbar-active'].join('-'),
  ['TITLEBAR', 'HEIGHT'].join('_'),
  ['CANVAS', 'GUTTER'].join('_'),
  ['CANVAS', 'CORNER_RADIUS'].join('_'),
  ['INSPECTOR', 'WIDTH'].join('_'),
  ['INSPECTOR', 'OFFSET'].join('_'),
  ['INSPECTOR', 'MODULE_RADIUS'].join('_'),
  ['INSPECTOR', 'CONTROLS_TOP'].join('_'),
  ['INSPECTOR', 'TOP_OFFSET'].join('_'),
  ['macos', 'titlebar-panel-inset'].join('-'),
];
```

Report the exact file and retired token for every match. Explicitly assert that
the editor `shell/metrics.ts` legacy file does not exist. Separately inspect
`src/features/editor/ui/editor/components/TopBar.tsx` and reject `h-[42px]`, so
feature-local copies of the global bar height cannot return.

- [ ] **Step 3: Run the focused tests and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/shared/app-shell/metrics.test.ts \
  __tests__/shared/app-shell/AppShellVocabulary.test.ts \
  --maxWorkers=1
```

Expected: FAIL because the global exports do not exist and retired vocabulary is
still present.

- [ ] **Step 4: Replace metrics with the final global API**

Implement only the final constants:

```ts
export const APP_SHELL_BAR_HEIGHT = 42;
export const WORK_SURFACE_CORNER_RADIUS = 16;
export const WORK_SURFACE_GUTTER = 6;
export const CONTROL_HEIGHT = 30;

export const RIGHT_PANEL_WIDTH = 264;
export const RIGHT_PANEL_OFFSET = 12;
export const RIGHT_PANEL_MODULE_RADIUS = 10;
export const RIGHT_CONTROLS_TOP =
  APP_SHELL_BAR_HEIGHT +
  (APP_SHELL_BAR_HEIGHT - CONTROL_HEIGHT) / 2;
export const RIGHT_PANEL_TOP = APP_SHELL_BAR_HEIGHT * 2;
```

Keep global sidebar and traffic-light metrics unchanged. Delete the editor
metrics re-export module and import directly from `@/shared/app-shell`.

In `AppShell.Frame`, publish the only CSS-facing value from that constant:

```tsx
style={{
  ...style,
  '--app-shell-bar-height': `${APP_SHELL_BAR_HEIGHT}px`,
  gridTemplateRows: `${APP_SHELL_BAR_HEIGHT}px minmax(0, 1fr)`,
} as CSSProperties}
```

Caller styles are spread first intentionally: neither the authoritative CSS
variable nor the grid row derived from it is overrideable at a callsite.

Replace the old macOS custom property with a descendant class:

```css
.app-shell-titlebar-inset {
  padding-top: 0;
}

.native-macos .app-shell-titlebar-inset {
  padding-top: var(--app-shell-bar-height);
}
```

Apply that class to the docked editor panel. Remove
`--macos-titlebar-panel-inset: 42px`. Change the legacy editor TopBar component
to use `style={{ height: APP_SHELL_BAR_HEIGHT }}` rather than `h-[42px]`.

- [ ] **Step 5: Replace the opaque chrome token family**

In `styles/index.css`, rename every source token and Tailwind theme mapping:

```css
--color-app-shell: var(--app-shell-bg);
--color-app-surface: var(--app-surface-bg);
--color-app-control: var(--app-control-bg);
--color-app-control-hover: var(--app-control-hover-bg);
--color-app-row-hover: var(--app-row-hover-bg);
--color-app-inverted: var(--app-inverted-bg);
--color-app-inverted-foreground: var(--app-inverted-foreground);
--color-app-ink: var(--app-ink);
--color-app-label-muted: var(--app-label-muted);
```

Rename light/dark definitions, `--app-surface-shadow`, and
`--app-toolbar-active-bg`. Repoint `floating-*` directly to the new global
sources. Do not leave old variables as fallbacks.

- [ ] **Step 6: Update every production and test callsite**

Apply the complete rename in files returned by the File Map command. Examples:

```tsx
className='bg-app-shell'
className='bg-app-surface'
className='bg-app-control hover:bg-app-control-hover'
style={{ boxShadow: 'var(--app-surface-shadow)' }}
```

Update metric imports to global names. Do not keep transitional re-exports or
dual token values.

- [ ] **Step 7: Run all affected product tests and verify GREEN**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/shared/app-shell/metrics.test.ts \
  __tests__/shared/app-shell/AppShellVocabulary.test.ts \
  --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project unit --project dom \
  --maxWorkers=1
corepack pnpm --filter @repo/product check-types
```

Expected: the complete product unit/DOM suite passes and TypeScript reports no
errors. This broad checkpoint is required because the token rename touches many
otherwise unrelated chrome consumers.

- [ ] **Step 8: Commit the complete vocabulary**

```bash
git add packages/client/product/src packages/client/product/__tests__
git commit -m "refactor(product): globalize app shell vocabulary"
```

## Task 2: Build the shared work-surface frame

**Files:**
- Create: `packages/client/product/src/shared/app-shell/components/WorkSurfaceFrame.tsx`
- Modify: `packages/client/product/src/shared/app-shell/index.ts`
- Create: `packages/client/product/__tests__/shared/app-shell/WorkSurfaceFrame.dom.test.tsx`

- [ ] **Step 1: Write the failing shared-frame tests**

Render:

```tsx
const surfaceRef = createRef<HTMLDivElement>();

render(
  <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER} surfaceRef={surfaceRef}>
    <button type='button'>Dashboard action</button>
  </AppShell.WorkSurfaceFrame>,
);
```

Assert:

- the inner box receives `surfaceRef` and children;
- top is `0`, left is the supplied inset, right/bottom equal the global gutter;
- radius, overflow, and `var(--app-surface-shadow)` are present;
- four distinct inverse corner masks and the expected gutter strips exist;
- every decoration and frame boundary is pointer-transparent;
- a child with `pointer-events-auto` remains interactive;
- the inner box is a min-zero flex host and its `AppShell.WorkSurface` child
  fills the available framed height;
- `leftInset={0}` removes the left gutter strip.

- [ ] **Step 2: Run the shared-frame test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/shared/app-shell/WorkSurfaceFrame.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL because `AppShell.WorkSurfaceFrame` is undefined.

- [ ] **Step 3: Implement the shared frame**

Implement the exact DOM contract from the spec:

```tsx
interface WorkSurfaceFrameProps extends ComponentPropsWithoutRef<'div'> {
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  surfaceClassName?: string;
}
```

The root is relative/flexing/pointer-transparent. The inner box is absolute,
transparent by default, rounded, overflow-hidden, shadowed, and receives
`surfaceRef` and `children`. It is also `display:flex`, `min-width:0`, and
`min-height:0`, so `AppShell.WorkSurface` fills the absolute box through its
existing `flex-1` contract. It remains `pointer-events-none`; dashboard content
opts back in explicitly while the editor surface stays pointer-transparent.
Shell-colored gutter strips and inverse masks are private helpers in the same
file. Use only `WORK_SURFACE_*` metrics and `var(--app-shell-bg)` /
`bg-app-shell`.

- [ ] **Step 4: Export and verify GREEN**

Add `WorkSurfaceFrame: AppShellWorkSurfaceFrame` to the AppShell compound
export, then rerun Step 2.

Expected: all shared-frame tests PASS.

- [ ] **Step 5: Typecheck before commit**

Run:

```bash
corepack pnpm --filter @repo/product check-types
```

Expected: no TypeScript errors.

- [ ] **Step 6: Commit the shared frame**

```bash
git add packages/client/product/src/shared/app-shell \
  packages/client/product/__tests__/shared/app-shell/WorkSurfaceFrame.dom.test.tsx
git commit -m "feat(product): add shared work surface frame"
```

## Task 3: Make editor integration measurement-only

**Files:**
- Create: `packages/client/product/src/features/editor/templates/primary/shell/usePublishCanvasViewportRect.ts`
- Create: `packages/client/product/__tests__/editor/templates/primary/usePublishCanvasViewportRect.dom.test.tsx`
- Modify: `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
- Modify: `packages/client/product/__tests__/editor/templates/primary/EditorAppShell.dom.test.tsx`
- Modify: `packages/client/product/__tests__/shared/app-shell/AppShellVocabulary.test.ts`
- Delete: `packages/client/product/src/features/editor/templates/primary/shell/CanvasShellFrame.tsx`
- Delete: `packages/client/product/__tests__/editor/templates/primary/CanvasShellFrame.dom.test.tsx`

- [ ] **Step 1: Write the failing measurement-hook test**

Use a fixture that calls the hook and puts its ref on a plain div:

```tsx
function Fixture() {
  const surfaceRef = usePublishCanvasViewportRect();
  return <div ref={surfaceRef} data-testid='surface' />;
}
```

Stub `getBoundingClientRect` with a non-zero rect, trigger the installed
`ResizeObserver`, and assert `canvasViewportSizeStore.visible` receives
`{ x, y, width, height }`. Trigger `window.resize` after changing only `x` and
assert the move is published. Unmount and assert the zero rect is restored.

- [ ] **Step 2: Run the hook test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/editor/templates/primary/usePublishCanvasViewportRect.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL because the hook does not exist.

- [ ] **Step 3: Implement the measurement-only hook**

Return a stable `useRef<HTMLDivElement>(null)`. Use `useMountEffect` for the
external `ResizeObserver` and window listener lifecycle. Publish from
`getBoundingClientRect`; disconnect/remove listeners and clear the store on
teardown. Do not render JSX and do not import AppShell visuals.

- [ ] **Step 4: Verify the hook GREEN**

Rerun Step 2.

Expected: hook tests PASS.

- [ ] **Step 5: Write the failing editor composition assertion**

In `EditorAppShell.dom.test.tsx`, assert the editor contains one shared work
surface frame, its inner box starts at `left=0` while the sidebar is expanded,
and after collapsing the sidebar it starts at `WORK_SURFACE_GUTTER`. Assert the
canvas remains a full-window sibling beneath the shell and is not a child of the
frame.

- [ ] **Step 6: Replace editor visual composition**

In `Layout.tsx`:

```tsx
const canvasViewportRef = usePublishCanvasViewportRect();

<AppShell.WorkSurfaceFrame
  leftInset={sidebarCollapsed ? WORK_SURFACE_GUTTER : 0}
  surfaceRef={canvasViewportRef}
/>
```

Keep `Editor.Canvas` full-window. Delete `CanvasShellFrame.tsx` and its obsolete
test. No adapter component replaces it.

- [ ] **Step 7: Complete the permanent legacy guard**

Add `['Canvas', 'ShellFrame'].join('')` to the vocabulary guard and assert
`src/features/editor/templates/primary/shell/CanvasShellFrame.tsx` does not
exist. This happens only after the replacement is implemented, so earlier tasks
can remain green without a temporary exclusion or compatibility wrapper.

- [ ] **Step 8: Run editor and shared tests**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/shared/app-shell/AppShellVocabulary.test.ts \
  --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/editor/templates/primary/usePublishCanvasViewportRect.dom.test.tsx \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/shared/app-shell/WorkSurfaceFrame.dom.test.tsx \
  --maxWorkers=1
```

Expected: all files PASS.

- [ ] **Step 9: Typecheck before commit**

Run:

```bash
corepack pnpm --filter @repo/product check-types
```

Expected: no TypeScript errors.

- [ ] **Step 10: Commit editor integration**

```bash
git add packages/client/product/src/features/editor/templates/primary \
  packages/client/product/__tests__/editor/templates/primary \
  packages/client/product/__tests__/shared/app-shell/AppShellVocabulary.test.ts
git commit -m "refactor(product): compose editor work surface frame"
```

## Task 4: Move dashboard titles into the second bar

**Files:**
- Create: `packages/client/product/src/features/workspace-dashboard/shell/WorkspacePageHeader.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/workspace-collection/CollectionPage.tsx`
- Modify: dashboard Agent, Recent, Drafts, Projects, and Project page files
- Create: `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspacePageHeader.dom.test.tsx`
- Modify: relevant dashboard page DOM tests

- [ ] **Step 1: Write failing page-header tests**

Assert a composed header:

```tsx
render(
  <WorkspacePageHeader>
    <h1>Recent</h1>
  </WorkspacePageHeader>,
);
```

has height `APP_SHELL_BAR_HEIGHT`, vertically centers children, and accepts the
existing project breadcrumb without altering its link semantics.

Add route-page assertions for exactly one `h1`. On Agent, assert `Agent` is the
`h1` and `What can I design for you?` is an `h2`.

- [ ] **Step 2: Run focused page tests and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/shell/WorkspacePageHeader.dom.test.tsx \
  __tests__/features/workspace-dashboard/agent/AgentPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/recent/RecentPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/drafts/DraftsPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectsPage.dom.test.tsx \
  __tests__/features/workspace-dashboard/projects/ProjectPage.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL because the header does not exist and Agent has the prompt as its
only `h1`.

- [ ] **Step 3: Implement the shared dashboard page header**

Create a feature-shared header that composes arbitrary children, uses
`APP_SHELL_BAR_HEIGHT`, `px-6`, `shrink-0`, and vertical centering. Keep it
title/data-agnostic.

- [ ] **Step 4: Recompose every dashboard route**

Use `WorkspacePageHeader` through `CollectionPage.Header`. Remove the former
frame top padding while preserving:

- horizontal `24px` content spacing;
- existing toolbar margin and action composition;
- existing content scrolling;
- project breadcrumb and dynamic name;
- loading/error/not-found `Project` titles.

Wrap Agent in the same dashboard page frame, add the `Agent` page title, and
leave the prompt form centered in the remaining area with its prompt heading as
`h2`.

In `ProjectPage.dom.test.tsx`, render the loaded dynamic project route with a
spied `fake.catalog.listProjects`, assert the breadcrumb link still targets
Projects, the project name is the only `h1`, and `listProjects` is called
exactly once. Loading/error/not-found cases continue to render `Project`
without a shell/router query.

- [ ] **Step 5: Run dashboard page tests and verify GREEN**

Rerun the exact command from Step 2, then run:

```bash
corepack pnpm --filter @repo/product check-types
```

Expected: page/header tests PASS with one `h1` per route, one project query, and
TypeScript reports no errors.

- [ ] **Step 6: Commit page headers**

```bash
git add packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard
git commit -m "feat(product): add dashboard page header bar"
```

## Task 5: Align dashboard frame, toggle, and AI history

**Files:**
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
- Modify: `packages/client/product/src/features/workspace-dashboard/ai-history/AiHistoryPanel.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
- Modify: `packages/client/product/__tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx`

- [ ] **Step 1: Write failing dashboard geometry tests**

Keep the DOM tests behavioral and structural. Assert:

- main content and AI history are inside one
  `AppShell.WorkSurfaceFrame` / `AppShell.WorkSurface`;
- AI history is not wrapped in a separately painted work surface;
- the page title, history landmark, history heading, and toggle render;
- `AI history` remains inside the floating panel;
- collapse keeps the page mounted, removes history from the accessibility tree,
  and reopen restores its resized state;
- no zoom/view-options button exists.

Do not assert CSS classes, inline styles, or pixel geometry in DOM tests.
Runtime geometry belongs to Playwright MCP.

- [ ] **Step 2: Run the shell test and verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx \
  --maxWorkers=1
```

Expected: FAIL because AI history is still a sibling of the framed main work
surface.

- [ ] **Step 3: Compose the page and right track inside one shared surface**

Use:

```tsx
<AppShell.Main style={{ gridColumn: '2 / 4' }}>
  <AppShell.WorkSurfaceFrame
    leftInset={leftPanel.state.collapsed ? WORK_SURFACE_GUTTER : 0}
  >
    <AppShell.WorkSurface className='flex-row pointer-events-auto'>
      <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
        {children}
      </div>
      <AppShell.RightTrack>{/* floating AI-history card */}</AppShell.RightTrack>
    </AppShell.WorkSurface>
  </AppShell.WorkSurfaceFrame>
</AppShell.Main>
```

The right track reserves width inside the shared surface. Opening and resizing
it therefore reflows the page column; it never overlays dashboard content.
Remove the separate right-side `WorkSurface` and keep radius, gutter, background
and shadow ownership in the one shared surface/frame composition.

- [ ] **Step 4: Align the right-side second bar**

Compose `RightControls` inside the dashboard work surface and use the
second-bar-local control offset. Configure dashboard `Panel.Root` with local
top `APP_SHELL_BAR_HEIGHT` because the work surface begins at viewport `H`.
Keep the toggle outside the floating card.

- [ ] **Step 5: Run shell tests and verify GREEN**

Rerun Step 2, then run:

```bash
corepack pnpm --filter @repo/product check-types
```

Expected: all dashboard shell/history tests PASS and TypeScript reports no
errors.

- [ ] **Step 6: Commit dashboard geometry**

```bash
git add packages/client/product/src/features/workspace-dashboard \
  packages/client/product/__tests__/features/workspace-dashboard
git commit -m "fix(product): align dashboard work surface chrome"
```

## Task 6: Prove the day-zero architecture and runtime geometry

**Files:**
- Modify as needed only when verification exposes a defect.
- Update checked boxes in this plan after each completed task.

- [ ] **Step 1: Run the legacy-name/file audit**

Run:

```bash
test ! -e packages/client/product/src/features/editor/templates/primary/shell/CanvasShellFrame.tsx
test ! -e packages/client/product/src/features/editor/templates/primary/shell/metrics.ts
! rg -n "CanvasShellFrame|macos-titlebar-panel-inset|editor-(shell|surface|control|control-hover|row-hover|inverted|ink|label-muted|toolbar-active)|CANVAS_(CORNER_RADIUS|GUTTER)|INSPECTOR_(WIDTH|OFFSET|MODULE_RADIUS|CONTROLS_TOP|TOP_OFFSET)|TITLEBAR_HEIGHT" \
  packages/client/product/src packages/client/product/__tests__
```

Expected: both files are absent and `rg` prints no matches.

- [ ] **Step 2: Run all focused product tests**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/shared/app-shell/metrics.test.ts \
  __tests__/shared/app-shell/AppShellVocabulary.test.ts \
  --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/shared/app-shell/AppShell.dom.test.tsx \
  __tests__/shared/app-shell/WorkSurfaceFrame.dom.test.tsx \
  __tests__/shared/panel/Root.dom.test.tsx \
  __tests__/editor/templates/primary/usePublishCanvasViewportRect.dom.test.tsx \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspacePageHeader.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/ai-history/AiHistoryPanel.dom.test.tsx \
  --maxWorkers=1
```

Expected: all focused tests PASS.

- [ ] **Step 3: Run the complete product suite**

Run:

```bash
corepack pnpm --filter @repo/product test -- --maxWorkers=1
```

Expected: the complete `@repo/product` Vitest suite, including configured
projects, passes.

- [ ] **Step 4: Run static verification**

Run:

```bash
corepack pnpm --filter @repo/product check-types
corepack pnpm --filter web check-types
corepack pnpm --filter @repo/product lint
corepack pnpm --filter web lint
git diff --check
```

Expected: type checks and lint exit zero; no whitespace errors.

- [ ] **Step 5: Verify dashboard with Playwright MCP**

Use the Browser plugin and local dev server. On Agent, Recent, Drafts, Projects,
and one Project route, measure:

- first bar `y=0..42`;
- second page-title/control bar `y=42..84`;
- AI-history panel top `y=84`;
- equal global work-surface right/bottom gutters;
- computed work-surface shadow equals `var(--app-surface-shadow)`;
- collapse/expand preserves bar geometry;
- main content reflows around both side panels and AI history shares one
  continuous `#fcfcfc` surface with the page;
- no editor zoom control appears.

- [ ] **Step 6: Verify editor with Playwright MCP**

Measure:

- titlebar `y=0..42`;
- right controls centered inside `y=42..84`;
- inspector top `y=84`;
- work-surface/canvas frame begins at `y=42`, retains the shared bottom/right
  gutters and computed shadow;
- the inspector remains an overlay and opening/resizing it does not reduce the
  canvas layout width;
- canvas remains interactive beneath the right-only second bar;
- sidebar resize/collapse still updates the visible rect and left inset.

- [ ] **Step 7: Request code review**

Use `requesting-code-review` with the spec, plan, commit range, and fresh
verification evidence. Fix every critical/important issue and rerun affected
checks.

- [ ] **Step 8: Commit final verification fixes**

```bash
git add packages/client/product apps/web
git commit -m "test(product): enforce global shell architecture"
```

- [ ] **Step 9: Push the existing draft PR branch**

```bash
git push origin codex/workspace-dashboard-plan
```

Expected: the existing draft PR updates with the complete implementation.
