# Shared Work Surface Background Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give dashboard Main content and the editor canvas one shared `#fcfcfc` default work-surface color without changing shell chrome, panel geometry, editor customization, or canvas rendering behavior.

**Architecture:** Add a neutral shared color constant and an explicit `AppShell.WorkSurface` compound slot. The slot owns the fixed-light background and the small light semantic-token scope needed by dashboard content under dark application chrome; the editor consumes only the shared default constant. Remove the unused canvas-specific background CSS token and enforce the single source through architecture tests.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4 variables, Vitest, Testing Library, existing compound `AppShell`.

---

## File Map

- Create `packages/client/product/src/shared/work-surface.ts`
  - Owns the only `#fcfcfc` production literal and exports `DEFAULT_WORK_SURFACE_COLOR`.
- Create `packages/client/product/src/shared/app-shell/components/WorkSurface.tsx`
  - Implements the pure compound surface slot and its light semantic-token scope.
- Modify `packages/client/product/src/shared/app-shell/index.ts`
  - Exposes `AppShell.WorkSurface` without coupling consumers to a UI barrel.
- Modify `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
  - Composes dashboard Main content inside `AppShell.WorkSurface`.
- Modify `packages/client/product/src/features/editor/core/stores/canvasPreferences.ts`
  - Replaces the editor-only default literal with the shared default.
- Modify `packages/client/product/src/styles/index.css`
  - Removes unused `canvas-bg` theme and Tailwind aliases while preserving `canvas-dot`.
- Modify `packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx`
  - Covers surface props, color, and fixed-light semantic tokens.
- Modify `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
  - Covers Main-only surface placement and dark-ancestor isolation.
- Modify `packages/client/product/__tests__/editor/core/stores/canvasPreferences.test.ts`
  - Locks the exact approved default and shared editor consumption.
- Create `packages/client/product/__tests__/architecture/workSurface.architecture.test.ts`
  - Rejects obsolete token names and duplicate production color literals.
- Create `apps/web/e2e/work-surface.spec.ts`
  - Verifies real compiled light/dark CSS contrast and unchanged dark chrome.

## Task 1: Add the Shared Compound Work Surface

**Files:**
- Create: `packages/client/product/src/shared/work-surface.ts`
- Create: `packages/client/product/src/shared/app-shell/components/WorkSurface.tsx`
- Modify: `packages/client/product/src/shared/app-shell/index.ts`
- Test: `packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx`
- Test: `packages/client/product/__tests__/architecture/workSurface.architecture.test.ts`

- [ ] **Step 1: Write the failing single-source architecture test**

Create `workSurface.architecture.test.ts` with a recursive `src` scan:

```ts
it('owns the approved work-surface color in one neutral module', () => {
  expect(productionLiteralOccurrences('#fcfcfc')).toEqual([
    'shared/work-surface.ts',
  ]);
});
```

The helper returns one source-relative path per literal match, including
duplicate paths when one file repeats the value. Before production code exists,
the actual result must be `[]`.

- [ ] **Step 2: Run the architecture test to verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/workSurface.architecture.test.ts
```

Expected: FAIL because `shared/work-surface.ts` does not exist and no production
file owns `#fcfcfc`.

- [ ] **Step 3: Add the single shared default and verify the architecture contract**

Create `src/shared/work-surface.ts`:

```ts
export const DEFAULT_WORK_SURFACE_COLOR = '#fcfcfc';
```

Do not add the literal anywhere else in product source. Rerun the architecture
command from Step 2 and expect GREEN before introducing the component contract.

- [ ] **Step 4: Write the failing AppShell surface tests**

Append a focused test:

```tsx
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

it('composes a fixed-light work surface while preserving ordinary div props', () => {
  render(
    <AppShell.WorkSurface
      aria-label='Work surface'
      className='custom-surface'
      style={{ padding: 8 }}
    >
      Content
    </AppShell.WorkSurface>,
  );

  const surface = screen.getByLabelText('Work surface');
  expect(surface.parentElement).not.toBeNull();
  expect(surface.classList.contains('custom-surface')).toBe(true);
  expect(surface.style.backgroundColor).toBe('rgb(252, 252, 252)');
  expect(surface.style.padding).toBe('8px');
  expect(surface.style.getPropertyValue('--foreground')).toBe('#111318');
  expect(surface.style.getPropertyValue('--editor-surface-bg')).toBe('#ffffff');
});
```

Import `DEFAULT_WORK_SURFACE_COLOR` and add:

```ts
expect(DEFAULT_WORK_SURFACE_COLOR).toBe('#fcfcfc');
```

Add a separate merge-order test:

```tsx
it('allows a caller to override the default surface style explicitly', () => {
  render(
    <AppShell.WorkSurface
      aria-label='Overridden work surface'
      style={{ backgroundColor: '#000000' }}
    />,
  );

  expect(
    screen.getByLabelText('Overridden work surface').style.backgroundColor,
  ).toBe('rgb(0, 0, 0)');
});
```

- [ ] **Step 5: Run the component test to verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/shared/app-shell/AppShell.dom.test.tsx --maxWorkers=1
```

Expected: FAIL specifically because `AppShell.WorkSurface` does not exist; the
shared color module already resolves and its exact-value assertion passes.

- [ ] **Step 6: Implement the pure compound slot**

Create `components/WorkSurface.tsx` with ordinary `div` props. Merge the owned
defaults before caller styles so standard React style composition remains
available:

```tsx
import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { DEFAULT_WORK_SURFACE_COLOR } from '../../work-surface';

type WorkSurfaceStyle = CSSProperties & {
  '--foreground'?: string;
  '--foreground-secondary'?: string;
  '--foreground-muted'?: string;
  '--foreground-subtle'?: string;
  '--surface-hover'?: string;
  '--editor-surface-bg'?: string;
  '--editor-control-bg'?: string;
  '--editor-control-hover-bg'?: string;
};

const LIGHT_WORK_SURFACE_STYLE: WorkSurfaceStyle = {
  backgroundColor: DEFAULT_WORK_SURFACE_COLOR,
  colorScheme: 'light',
  '--foreground': '#111318',
  '--foreground-secondary': '#111318',
  '--foreground-muted': '#111318',
  '--foreground-subtle': '#484848',
  '--surface-hover': 'rgba(255, 255, 255, 0.85)',
  '--editor-surface-bg': '#ffffff',
  '--editor-control-bg': '#f3f3f3',
  '--editor-control-hover-bg': '#ededed',
};

export function AppShellWorkSurface({
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      data-work-surface=''
      className={cn(
        'relative flex min-h-0 min-w-0 w-full flex-1 flex-col',
        className,
      )}
      style={{ ...LIGHT_WORK_SURFACE_STYLE, ...style }}
      {...props}
    />
  );
}
```

No context, state, effect, or boolean visual prop belongs in this component.

- [ ] **Step 7: Expose the compound API**

Update `shared/app-shell/index.ts`:

```ts
import { AppShellWorkSurface } from './components/WorkSurface';

export const AppShell = {
  // existing slots
  WorkSurface: AppShellWorkSurface,
};
```

Preserve every existing key and export.

- [ ] **Step 8: Verify GREEN and mutation-check single-source ownership**

Run the exact test commands from Steps 2 and 5, then:

```bash
corepack pnpm --filter @repo/product check-types
```

Expected: AppShell test PASS and no type errors.

Temporarily add a second `#fcfcfc` occurrence inside
`shared/work-surface.ts` and rerun the architecture test. Expected: FAIL with
the same owning path listed twice. Remove the mutation and rerun to GREEN.

- [ ] **Step 9: Commit**

```bash
git add packages/client/product/src/shared/work-surface.ts \
  packages/client/product/src/shared/app-shell/components/WorkSurface.tsx \
  packages/client/product/src/shared/app-shell/index.ts \
  packages/client/product/__tests__/shared/app-shell/AppShell.dom.test.tsx \
  packages/client/product/__tests__/architecture/workSurface.architecture.test.ts
git commit -m "feat(product): add shared work surface"
```

## Task 2: Compose Dashboard Main and Migrate the Canvas Default

**Files:**
- Modify: `packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx`
- Modify: `packages/client/product/src/features/editor/core/stores/canvasPreferences.ts`
- Test: `packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx`
- Test: `packages/client/product/__tests__/editor/core/stores/canvasPreferences.test.ts`
- Test: `packages/client/product/__tests__/architecture/workSurface.architecture.test.ts`
- Test: `apps/web/e2e/work-surface.spec.ts`

- [ ] **Step 1: Write failing dashboard placement and theme-scope tests**

Extend `WorkspaceAppShell.dom.test.tsx`:

```tsx
it('limits the shared work surface to Main below the titlebar', () => {
  render(<DashboardShell />);

  const shell = screen.getByRole('region', { name: 'Workspace dashboard' });
  const main = screen.getByRole('main');
  const surface = main.querySelector<HTMLElement>('[data-work-surface]');

  expect(surface).not.toBeNull();
  expect(surface?.parentElement).toBe(main);
  expect(surface?.style.backgroundColor).toBe('rgb(252, 252, 252)');
  expect(shell.matches('[data-work-surface]')).toBe(false);
  expect(
    screen
      .getByRole('complementary', { name: 'Workspace navigation' })
      .matches('[data-work-surface]'),
  ).toBe(false);
  expect(
    screen
      .getByRole('complementary', { name: 'AI history' })
      .matches('[data-work-surface]'),
  ).toBe(false);
});

```

- [ ] **Step 2: Add a persisted-custom hydration characterization test**

Seed a fresh local-storage mock before reloading the module:

```ts
it('hydrates a previously stored custom color instead of the new fallback', async () => {
  window.localStorage.setItem(
    `editor:${EDITOR_STORAGE_KEYS.canvasPreferences}`,
    JSON.stringify({
      background: { pattern: 'plain', color: '#112233' },
    }),
  );
  vi.resetModules();

  const { useCanvasPreferencesStore: reloadedStore } = await import(
    '@/features/editor/core/stores/canvasPreferences'
  );

  expect(reloadedStore.getState().background).toEqual({
    pattern: 'plain',
    color: '#112233',
  });
});
```

This proves existing free-tier local preferences survive the fallback change
after module initialization, not only after an in-memory setter call.

- [ ] **Step 3: Verify the hydration characterization is GREEN**

Run only the new characterization:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/editor/core/stores/canvasPreferences.test.ts \
  -t "hydrates a previously stored custom color"
```

Expected: PASS before the fallback changes.

- [ ] **Step 4: Lock the editor's exact new default before implementation**

In `canvasPreferences.test.ts`, import the neutral shared value directly and
add:

```ts
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

it('uses the approved shared work-surface default', () => {
  expect(DEFAULT_WORK_SURFACE_COLOR).toBe('#fcfcfc');
  expect(DEFAULT_CANVAS_PREFERENCES.background.color).toBe(
    DEFAULT_WORK_SURFACE_COLOR,
  );
});
```

Keep the existing custom-persistence tests unchanged.

- [ ] **Step 5: Extend the architecture contract before implementation**

Add source-specific assertions:

```ts
expect(
  source('features/editor/core/stores/canvasPreferences.ts'),
).toContain("from '@/shared/work-surface'");
expect(
  source('shared/app-shell/components/WorkSurface.tsx'),
).toContain("from '../../work-surface'");
expect(source('shared/app-shell/index.ts')).not.toContain(
  'DEFAULT_WORK_SURFACE_COLOR',
);
```

Expected before implementation: the editor source assertion FAILS.

- [ ] **Step 6: Write real-browser dark-theme coverage**

Create `apps/web/e2e/work-surface.spec.ts`:

```ts
import { expect, test } from '@playwright/test';

test('keeps fixed-light dashboard content readable inside dark chrome', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => document.documentElement.classList.add('dark'));

  await expect(page.locator('[data-work-surface]')).toHaveCSS(
    'background-color',
    'rgb(252, 252, 252)',
  );
  await expect(
    page.getByRole('heading', { name: 'What can I design for you?' }),
  ).toHaveCSS('color', 'rgb(17, 19, 24)');
  await expect(
    page.getByRole('button', {
      name: 'Design a personal finance dashboard',
    }),
  ).toHaveCSS('background-color', 'rgb(243, 243, 243)');
  await expect(
    page.getByRole('region', { name: 'Workspace dashboard' }),
  ).toHaveCSS('background-color', 'rgb(23, 23, 27)');
});
```

- [ ] **Step 7: Run every new behavior contract to verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/editor/core/stores/canvasPreferences.test.ts
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/workSurface.architecture.test.ts
corepack pnpm --filter web exec playwright test \
  e2e/work-surface.spec.ts --project=chromium
```

Expected: dashboard test FAIL because Main has no work surface; canvas test FAIL
because the editor still defaults to `#f6f7f8`; architecture FAILS because the
editor does not consume the neutral module; Playwright FAILS because the work
surface is absent. The hydration characterization remains GREEN.

- [ ] **Step 8: Compose the surface inside Main**

Replace only the Main content wrapper:

```tsx
<AppShell.Main>
  <AppShell.WorkSurface>
    <div
      className='flex h-full min-h-0 w-full min-w-0 flex-col'
      style={{ alignItems: 'center', justifyContent: 'center' }}
    >
      {children}
    </div>
  </AppShell.WorkSurface>
</AppShell.Main>
```

Do not move the surface to `AppShell.Frame`, `TopBar`, `LeftPanel`, or
`RightTrack`.

- [ ] **Step 9: Migrate the editor default**

In `canvasPreferences.ts`:

```ts
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

export const DEFAULT_CANVAS_PREFERENCES = deepFreeze({
  background: {
    pattern: 'dots',
    color: DEFAULT_WORK_SURFACE_COLOR,
  },
});
```

Do not change validation or persisted custom values. Existing users keep their
stored canvas color; only the fallback/default becomes `#fcfcfc`.

- [ ] **Step 10: Verify GREEN and real CSS behavior**

Rerun all four RED commands from Step 7, then:

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/features/editor/core/workspace/useLiveEditSession.dom.test.tsx \
  --maxWorkers=1
corepack pnpm --filter @repo/product check-types
```

Expected: all tests PASS; custom canvas preferences remain local and unchanged.

- [ ] **Step 11: Commit**

```bash
git add \
  packages/client/product/src/features/workspace-dashboard/shell/WorkspaceAppShell.tsx \
  packages/client/product/src/features/editor/core/stores/canvasPreferences.ts \
  packages/client/product/__tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  packages/client/product/__tests__/editor/core/stores/canvasPreferences.test.ts \
  packages/client/product/__tests__/architecture/workSurface.architecture.test.ts \
  apps/web/e2e/work-surface.spec.ts
git commit -m "feat(product): share dashboard and canvas background"
```

## Task 3: Remove the Obsolete Canvas Token and Enforce One Source

**Files:**
- Modify: `packages/client/product/__tests__/architecture/workSurface.architecture.test.ts`
- Modify: `packages/client/product/src/styles/index.css`

- [ ] **Step 1: Write the failing architecture test**

Extend the existing unit architecture suite:

```ts
it('does not expose the shared background through a canvas-specific token', () => {
  const styles = readFileSync(PRODUCT_STYLES, 'utf8');

  expect(styles).not.toContain('--canvas-bg');
  expect(styles).not.toContain('--color-canvas-bg');
  expect(styles).toContain('--canvas-dot');
});
```

Scan `src` only, not tests or documentation.

- [ ] **Step 2: Run the architecture test to verify RED**

Run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/workSurface.architecture.test.ts
```

Expected: FAIL because the obsolete canvas background tokens still exist.

- [ ] **Step 3: Remove only the dead background tokens**

From `styles/index.css`, delete:

```css
--color-canvas-bg: var(--canvas-bg);
--canvas-bg: ...;
```

Delete both light and dark `--canvas-bg` declarations. Preserve:

```css
--color-canvas-dot: var(--canvas-dot);
--canvas-dot: ...;
```

Do not rename dot/grid variables.

- [ ] **Step 4: Verify GREEN and mutation-check the token rule**

Run the Task 3 test and temporarily reintroduce `--canvas-bg` in a scratch diff
to confirm the test fails. Remove the mutation and rerun to GREEN.

Then run:

```bash
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/architecture/productDataHooks.architecture.test.ts \
  __tests__/architecture/workSurface.architecture.test.ts
```

Expected: all architecture tests PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product/src/styles/index.css \
  packages/client/product/__tests__/architecture/workSurface.architecture.test.ts
git commit -m "refactor(product): generalize work surface background"
```

## Task 4: Final Visual and Platform Verification

**Files:**
- Modify only if a verified defect is found in Tasks 1–3.

- [ ] **Step 1: Run focused product suites**

```bash
corepack pnpm --filter @repo/product test -- --project dom \
  __tests__/shared/app-shell/AppShell.dom.test.tsx \
  __tests__/features/workspace-dashboard/shell/WorkspaceAppShell.dom.test.tsx \
  __tests__/editor/templates/primary/EditorAppShell.dom.test.tsx \
  __tests__/features/editor/core/workspace/useLiveEditSession.dom.test.tsx \
  --maxWorkers=1
corepack pnpm --filter @repo/product test -- --project unit \
  __tests__/editor/core/stores/canvasPreferences.test.ts \
  __tests__/architecture/workSurface.architecture.test.ts
```

Expected: all focused suites PASS.

- [ ] **Step 2: Run static verification**

```bash
corepack pnpm --filter @repo/product check-types
corepack pnpm --filter @repo/product lint
corepack pnpm --filter web test
corepack pnpm --filter web check-types
corepack pnpm --filter native check-types:macos
git diff --check
```

Expected: no errors. Existing unrelated lint warnings may remain unchanged.

- [ ] **Step 3: Verify platform and production boundaries**

Run:

```bash
corepack pnpm lint:platform-boundaries
corepack pnpm --filter @repo/product test:production-bundles
```

Expected: web and native boundaries remain clean; E2E-only code remains absent
from normal production bundles.

- [ ] **Step 4: Inspect both target surfaces**

In the local app:

1. Open Agent and confirm the center Main area below the titlebar is `#fcfcfc`.
2. Collapse/expand left and right panels and confirm the surface follows only
   the changing Main track.
3. Confirm sidebar, titlebar, and AI history retain shell/panel backgrounds.
4. Add `.dark` through the normal theme control and confirm Main text/cards
   remain readable while chrome stays dark.
5. Open an editor workspace and confirm its default canvas is `#fcfcfc`.
6. Change the canvas color, reload, and confirm the custom local value persists.

- [ ] **Step 5: Final review and PR update**

Run a focused spec and quality review over the implementation commits. Address
findings test-first, confirm a clean worktree, push
`codex/workspace-dashboard-plan`, and verify draft PR #67 contains the new
commits without changing it out of draft state.
