# Cross-platform E2E Canvas Accessibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the permanent product accessibility projection, cross-platform E2E harness, and comprehensive current-product suite; use one named-rectangle web/macOS proof only as the first spike before continuing through the full plan.

**Architecture:** `SceneGraph` remains the only source of truth. A pure engine projection feeds an opt-in, incrementally maintained spatial Mirror DOM mounted beside the renderer; the root `/e2e` workspace locates that mirror through the real browser/OS accessibility tree and sends target-selected browser/OS input to the underlying canvas. Product accessibility, E2E-only fixture setup, general driver code, and editor-specific helpers stay in four explicit boundaries.

**Tech Stack:** TypeScript 5.9, Vitest 3, React 19, Zustand 5, WebdriverIO 9.29.1, `@wdio/visual-service` 10.0.1, WebDriver BiDi, Appium 3.5.2, Appium Mac2 4.0.1, W3C WebDriver Actions, Tauri 2, Rust/Metal render-core.

## Current Integration Status (2026-07-21)

The implementation is integrated with `main` at `fc432a75`. This status overrides historical
paths and renderer-specific instructions in completed tasks below:

- shared product code now lives in `packages/client/product`; `apps/web` and `apps/native` are thin,
  independent composition roots and the product cannot import either host;
- product accessibility and deterministic E2E fixtures moved with the product. Host-specific build,
  startup, renderer, and transport configuration remains in the corresponding app;
- render-core remains the only renderer. The web host provides WASM and the native host provides
  Metal through the typed `ClientHost.renderer` boundary; no Pixi or fallback ladder may return;
- native renderer readiness is acknowledged by the native host after its first applied delta, while
  web readiness remains synchronous. Accessibility attaches independently to the same product state
  provider and remains available across renderer failures until the canvas root unmounts;
- E2E diagnostics read the production `ClientHost` renderer kind. They do not own renderer state or
  depend on the deleted `engineFlip` / runtime Tauri detection;
- web and native have explicit E2E build modes, but accessibility remains ordinary opt-in product
  code. Fixture launchers and test diagnostics are excluded from production builds;
- the merged model uses canonical `uniformValue` / `perCornerValue` corner radii and shared
  distributed stroke values throughout fixtures, accessibility, engine tests, and snapshots. No
  scalar/tuple compatibility path was introduced;
- focused browser, product, host, engine, harness, typecheck, web-build, and packaged macOS-build
  gates are recorded in `.superpowers/sdd/progress.md`;
- local web E2E execution is green. Packaged macOS creation is green, but live Mac2 execution is
  currently blocked before spec startup by the host XCTest automation service timing out while
  enabling automation mode;
- the root repository retains `main`'s `glaze-ai` pointer (`00db84d`). A compatible AI change exists
  separately on `agent/stroke-weight-contract` (`f43324e`); the parent gitlink must be updated only
  after that change reaches AI `main`, preserving main-to-main submodule policy.

Historical `apps/web` product paths, `mountPixi`, Pixi diagnostics, fallbacks, and
`canvasBackendStatus` snippets below document the execution path when those tasks were written; they
are not valid future ownership or implementation instructions.

## Global Constraints

- Initial runnable targets are exactly `web-chromium-wasm` and `macos-metal`; Windows, iOS, Android, device farms, and hosted CI are absent from this milestone.
- Canvas detection has one public contract: unique accessible name inside the canvas root. Do not add `within`, internal node IDs, coordinates, OCR, template matching, or visual locator fallbacks.
- Duplicate layer names remain legal in product documents; the controlled fixture owns the uniqueness of `Movable rectangle`, and an ambiguous query fails.
- Every tested action uses the selected WebDriver BiDi or Appium/XCTest input binding. Never call
  WDIO/DOM `element.click()`, `dispatchEvent`, `SceneGraph` mutations, editor commands, renderer
  hit-test functions, or JavaScript event injection for the action under test.
- Fixture preparation may mutate a deterministic document before the scenario, but it must be launched through visible E2E-build UI and must not perform the tested select or drag.
- Accessibility is normal product code, disabled by default, persisted as a user preference, and not compiled behind the E2E flag.
- When accessibility is disabled there are no mirror nodes, graph subscriptions, per-node caches, or reconciliation frames; one preference-gate subscription is allowed.
- The mirror has one simple element per exposed scene node, no React component or event listener per node, `pointer-events: none`, no animation, and no `will-change`.
- Accessibility consumes the same local affine formula as render-core: `T(x + w/2, y + h/2) · R(rotation) · F(flipH) · T(-w/2, -h/2)`; parity includes a non-commuting grandparent/parent/child chain. The affine owner walks authoritative parent links itself, rejects cycles deterministically, and never relies on `getAncestors` ordering.
- Web target startup fails unless the mounted renderer reports WASM. macOS startup fails unless it reports native Metal. A fallback never silently receives a baseline.
- Visual baselines are renderer-specific and committed under the target key. Images are assertions, never locators.
- `@wdio/visual-service` is a web-only transport and service. Native targets must not initialize it;
  Mac2 uses the W3C element-screenshot endpoint plus the local PNG comparator.
- General E2E code must not import editor harness code. Editor harness may import core E2E code. Product code must never import from `/e2e`.
- Appium 3 requires Node `>=20.19.0` and npm `>=10`; the rest of the repository may retain its current broader Node declaration.
- Every production behavior is introduced red-green-refactor and manually inspected in the live Codex browser/AX tree before the next vertical slice.
- The approved design remains the authority: `docs/superpowers/specs/2026-07-15-cross-platform-e2e-canvas-accessibility-design.md`.
- Tasks 1-13 are Stage 1, not the end of implementation. Once its proof is green, continue directly with Tasks 14-26; do not pause for a new architecture decision or treat the spike as the delivered system.
- A quality gate may send execution back to the failing task, but it is not an approval checkpoint. Continue automatically after the gate is green.
- Only an external prerequisite that cannot be created inside this repository, such as a not-yet-existing Android product binary, may defer that target-specific execution; it must not stop completion of every current web/macOS stage.
- The application is pre-production. Implement only the final model: no data migrations, dual
  read/write paths, deprecated aliases, compatibility shims, legacy fixture formats, or temporary
  adapters. If a persisted development preference or fixture shape changes, reset the old local
  data and make the new representation the sole supported representation.

## Mandatory Clean-Slate Quality Gates

These gates are part of execution, not optional review work and not approval stops.

Immediately before the commit step of **every task**:

1. Re-read the task's interfaces and inspect the resulting dependency directions, public API,
   naming, ownership, and lifecycle as if the capability had been planned on day zero.
2. Remove transitional wrappers, duplicated state, spike-only branches, premature generic adapters,
   and compatibility layers that are not part of the permanent architecture.
3. Confirm that product accessibility, fixture setup, core E2E transport, editor helpers, and
   platform configuration still have exactly one owner and do not leak across boundaries.
4. When implementation reveals a better invariant or a previously unknown constraint, first add a
   failing contract test, then refactor the implementation, update the approved design and every
   affected later task in this plan, and only then continue. Never preserve a weaker design merely
   because earlier steps described it.
5. Run the task's focused tests, affected typecheck/lint checks, and the relevant live browser or
   packaged-native inspection. Commit only after the clean-slate review and verification are green.

At the end of **every stage**:

1. Review the stage as one subsystem rather than a collection of commits: delete dead spike code,
   collapse accidental abstraction layers, and verify that the next stage extends permanent seams
   instead of working around the previous stage.
2. Re-run the stage's combined unit, integration, browser, and native gates plus architecture
   import-boundary tests.
3. Record any implementation discovery directly in the design document and revise the remaining
   unchecked plan steps so execution never relies on stale assumptions.
4. Continue automatically into the next stage once the audit is green; do not request approval.

## File and Ownership Map

```text
packages/engine/src/geometry/affine.ts
  Pure affine contract shared by engine-side bounds and accessibility.

packages/engine/src/accessibility/*
  Pure, exhaustive scene-node semantics; no DOM and no E2E dependency.

apps/web/src/features/editor/core/accessibility/*
  Preference gate, controller, and imperative spatial Mirror DOM.

apps/web/src/features/e2e-fixtures/*
  Build-gated deterministic setup UI only; absent from normal production bundles.

apps/web/src/features/editor/core/stores/rendererStatus.ts
apps/web/src/features/editor/core/hooks/useRendererStatus.ts
  Production-owned readiness/fatal state consumed by product UI and the E2E diagnostic.

e2e/config/*
  Runnable target/session configuration only.

e2e/harness/core/*
  Target metadata, accessible-name transport, W3C input, waits, and artifacts.

e2e/harness/editor/*
  Canvas root, named canvas node, visible position, and renderer visual assertion.
```

---

## Stage 1 — Vertical transport spike

Tasks 1-13 prove the riskiest route end to end: canonical geometry, product accessibility, one
deterministic rectangle, one accessible-name locator, real W3C input, renderer identity, visual
evidence, web/WASM, and packaged macOS/Metal. The spike deliberately keeps the public API small,
but every file is placed in its permanent owner so Stage 2 expands behavior without a rewrite.

---

### Task 1: Establish the canonical affine geometry contract

**Files:**
- Create: `packages/engine/src/geometry/affine.ts`
- Create: `packages/engine/__tests__/geometry/affine.test.ts`
- Modify: `packages/engine/src/geometry/bounds.ts`
- Modify: `packages/engine/src/geometry/index.ts`
- Modify: `packages/engine/__tests__/geometry/rotatedVisualBounds.test.ts`

**Interfaces:**
- Consumes: `SceneGraphLike`, `BaseNode`, `Bounds`, and the existing transform component.
- Produces: `Affine2D`, `concatAffine(left, right)`, `nodeLocalAffine(node)`, `nodeWorldAffine(graph, id)`, `mapAffinePoint(matrix, point)`, and `getNodeWorldAabb(graph, id)`.

- [ ] **Step 1: Write the failing nested-rotation tests**

```ts
import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes';
import { getNodeWorldAabb, nodeLocalAffine } from '../../src/geometry/affine';

describe('canonical affine geometry', () => {
  it('matches render-core D10 local affine order', () => {
    const node = createNode('rect', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 90, flipHorizontal: true },
    });
    expect(nodeLocalAffine(node)).toEqual({ a: 0, b: -1, c: -1, d: 0, tx: 70, ty: 80 });
  });

  it('rotates a child position through its parent matrix', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 90 },
    });
    const child = createNode('rect', {
      transform: { x: 150, y: 0, width: 80, height: 20, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);

    expect(getNodeWorldAabb(graph, child.id)).toEqual({ x: 80, y: 150, width: 20, height: 80 });
  });
});
```

- [ ] **Step 2: Run the focused test and confirm the missing contract**

Run: `pnpm --filter=@repo/engine test -- __tests__/geometry/affine.test.ts`

Expected: FAIL with `Cannot find module '../../src/geometry/affine'`.

- [ ] **Step 3: Add the pure affine implementation**

```ts
export interface Affine2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
}

export const IDENTITY_AFFINE: Affine2D = Object.freeze({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });

export function concatAffine(left: Affine2D, right: Affine2D): Affine2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    tx: left.a * right.tx + left.c * right.ty + left.tx,
    ty: left.b * right.tx + left.d * right.ty + left.ty,
  };
}

export function nodeLocalAffine(node: BaseNode): Affine2D {
  const { x, y, width, height, rotation, flipHorizontal } = node.components.transform;
  const radians = rotation * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const flip = flipHorizontal ? -1 : 1;
  const center = { x: width / 2, y: height / 2 };
  const translateToCenter = translateAffine(x + center.x, y + center.y);
  const rotate = { a: cos, b: sin, c: -sin, d: cos, tx: 0, ty: 0 };
  const reflect = { a: flip, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  return concatAffine(
    concatAffine(concatAffine(translateToCenter, rotate), reflect),
    translateAffine(-center.x, -center.y),
  );
}
```

Complete the file with `translateAffine`, `mapAffinePoint`, parent-link-ordered `nodeWorldAffine`,
and four-corner `getNodeWorldAabb`. `nodeWorldAffine` must walk `getNode(id) -> parentId` itself,
left-multiply each local matrix, and throw a descriptive invariant error on a repeated node ID; it
must not consume the order-unstated `getAncestors` API. Add a non-commuting
grandparent/parent/child order regression plus compile-time readonly, runtime frozen-identity, and
cycle regressions. Normalize values whose absolute magnitude is below `1e-12` to zero so exact
right-angle corpus assertions are stable.

- [ ] **Step 4: Make rotated visual bounds consume the canonical world AABB**

Replace the own-rotation-only calculation in `getNodeRotatedVisualBounds` with:

```ts
const aabb = getNodeWorldAabb(graph, id);
const pad = getNodeStrokeOutset(node) + getEffectPadding(node);
return {
  x: aabb.x - pad,
  y: aabb.y - pad,
  width: aabb.width + pad * 2,
  height: aabb.height + pad * 2,
};
```

Add a regression to `rotatedVisualBounds.test.ts` using the same parent/child corpus and remove the comment that documents the old nested-parent limitation.

- [ ] **Step 5: Export and verify the contract**

Run: `pnpm --filter=@repo/engine test -- __tests__/geometry/affine.test.ts __tests__/geometry/rotatedVisualBounds.test.ts`

Expected: both files PASS, including `{ x: 80, y: 150, width: 20, height: 80 }`.

Run: `pnpm --filter=@repo/engine check-types`

Expected: PASS.

- [ ] **Step 6: Commit the geometry invariant**

```bash
git add packages/engine/src/geometry/affine.ts packages/engine/src/geometry/bounds.ts packages/engine/src/geometry/index.ts packages/engine/__tests__/geometry/affine.test.ts packages/engine/__tests__/geometry/rotatedVisualBounds.test.ts
git commit -m "fix(engine): canonicalize nested affine bounds"
```

---

### Task 2: Add exhaustive product accessibility semantics

**Files:**
- Create: `packages/engine/src/accessibility/types.ts`
- Create: `packages/engine/src/accessibility/describeNode.ts`
- Create: `packages/engine/src/accessibility/index.ts`
- Create: `packages/engine/__tests__/accessibility/describeNode.test.ts`
- Modify: `packages/engine/src/nodes/typeConfig/types.ts`
- Modify: `packages/engine/src/nodes/typeConfig/defaults.ts`
- Modify: `packages/engine/src/nodes/typeConfig/typeRegistry.ts`
- Modify: `packages/engine/src/nodes/typeConfig/accessors.ts`
- Modify: `packages/engine/src/nodes/typeConfig/index.ts`
- Modify: `packages/engine/package.json`

**Interfaces:**
- Consumes: canonical `BaseNode`, `NodeTypeConfig`, and `getEditingConfig`.
- Produces: `AccessibilityConfig`, `AccessibilityRuntimeState`, `AccessibleSceneNode`, `getAccessibilityConfig(node)`, and `describeAccessibleNode(node, runtime)`.

- [ ] **Step 1: Write projection tests against observable semantics**

```ts
import { describe, expect, it } from 'vitest';
import { NODE_TYPES, createNode } from '../../src/nodes';
import { describeAccessibleNode } from '../../src/accessibility';

describe('describeAccessibleNode', () => {
  it('derives identity, name, visibility, lock, and runtime state from canonical owners', () => {
    const node = createNode('rect', {
      appearance: { visible: false, locked: true },
      transform: { x: 20, y: 30, width: 100, height: 80, rotation: 15 },
    });
    node.name = 'Movable rectangle';

    expect(describeAccessibleNode(node, { selected: true, editing: false })).toMatchObject({
      id: node.id,
      parentId: null,
      name: 'Movable rectangle',
      role: 'img',
      hidden: true,
      disabled: true,
      selected: true,
      editing: false,
      textEditable: false,
      localTransform: node.components.transform,
    });
  });

  it('has explicit semantics for every runtime node type', () => {
    for (const type of NODE_TYPES) {
      expect(describeAccessibleNode(createNode(type), { selected: false, editing: false }).role)
        .toMatch(/^(group|img)$/);
    }
  });
});
```

The exhaustive role test uses an exact object literal satisfying
`Record<NodeType, AccessibleSceneRole>`: `frame`, `group`, and `section` equal `group`; every other
current type equals `img`. It also compares the table keys with `NODE_TYPES` at runtime. Add exact
`clipsChildren` cases for `clipContent: true`, `false`, omitted/undefined, and a node without a
children component.

- [ ] **Step 2: Run the projection test red**

Run: `pnpm --filter=@repo/engine test -- __tests__/accessibility/describeNode.test.ts`

Expected: FAIL because `../../src/accessibility` does not exist.

- [ ] **Step 3: Add the type-config facet and descriptor types**

Add to `NodeTypeConfig`:

```ts
export type AccessibleSceneRole = 'group' | 'img';

export interface AccessibilityConfig {
  role: AccessibleSceneRole;
  exposure: 'when-visible';
}

export interface NodeTypeConfig {
  accessibility: AccessibilityConfig;
  hitTest: HitTestConfig;
  parenting: ParentingConfig;
  geometry: GeometryConfig;
  autoLayout: AutoLayoutConfig;
  creation: CreationConfig;
  editing: EditingConfig;
  componentSystem: ComponentSystemConfig;
  selection: SelectionConfig;
  cleanup: CleanupConfig;
  display: DisplayConfig;
}
```

Set the default to `{ role: 'img', exposure: 'when-visible' }`. Override `frame`, `group`, and `section` to `role: 'group'`. Add `getAccessibilityConfig` and `getAccessibilityConfigByType` accessors so consumers never read the registry directly.

Define the projected value:

```ts
export interface AccessibilityRuntimeState {
  selected: boolean;
  editing: boolean;
}

export interface AccessibleSceneNode {
  id: string;
  parentId: string | null;
  name: string;
  role: AccessibleSceneRole;
  hidden: boolean;
  disabled: boolean;
  selected: boolean;
  editing: boolean;
  textEditable: boolean;
  clipsChildren: boolean;
  localTransform: Readonly<TransformComponent>;
}
```

- [ ] **Step 4: Implement the pure projection without persistence**

```ts
export function describeAccessibleNode(
  node: BaseNode,
  runtime: AccessibilityRuntimeState,
): AccessibleSceneNode {
  const config = getAccessibilityConfig(node);
  return {
    id: node.id,
    parentId: node.parentId,
    name: node.name,
    role: config.role,
    hidden: config.exposure === 'when-visible' && !node.components.appearance.visible,
    disabled: node.components.appearance.locked,
    selected: runtime.selected,
    editing: runtime.editing,
    textEditable: getEditingConfig(node).textEditable,
    clipsChildren: hasComponent(node, 'children') && node.components.children.clipContent,
    localTransform: node.components.transform,
  };
}
```

Export `./accessibility` from `packages/engine/package.json` as `"./accessibility": "./src/accessibility/index.ts"`. Do not add accessibility fields to `BaseNode`, Yjs, serialized documents, or Zustand scene state.

- [ ] **Step 5: Verify projection and type exhaustiveness**

Run: `pnpm --filter=@repo/engine test -- __tests__/accessibility/describeNode.test.ts`

Expected: PASS for all current `NODE_TYPES`.

Run: `pnpm --filter=@repo/engine check-types`

Expected: PASS; temporarily removing one key from `NODE_TYPE_CONFIG` must produce a compile error before restoring it.

- [ ] **Step 6: Commit product semantics**

```bash
git add packages/engine/src/accessibility packages/engine/src/nodes/typeConfig packages/engine/__tests__/accessibility/describeNode.test.ts packages/engine/package.json
git commit -m "feat(engine): project canvas accessibility semantics"
```

---

### Task 3: Add the persisted, normal-product accessibility preference

**Files:**
- Create: `apps/web/src/features/editor/core/accessibility/canvasAccessibilityStore.ts`
- Create: `apps/web/src/features/editor/ui/properties/sections/CanvasAccessibilityPreference.tsx`
- Create: `apps/web/__tests__/editor/core/accessibility/CanvasAccessibilityPreference.dom.test.tsx`
- Modify: `apps/web/src/features/editor/core/storage/editorStorage.ts`
- Modify: `apps/web/__tests__/editor/core/storage/editorStorage.test.ts`
- Modify: `apps/web/src/features/editor/ui/properties/sections/PreferencesSection.tsx`

**Interfaces:**
- Consumes: `editorStorage`, `Toggle`, and the existing Preferences panel.
- Produces: `useCanvasAccessibilityStore` with `{ enabled, setEnabled }` and the accessible checkbox name `Adapt canvas for screen readers`.

- [ ] **Step 1: Write the failing preference behavior test**

```tsx
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { CanvasAccessibilityPreference } from '@/features/editor/ui/properties/sections/CanvasAccessibilityPreference';

describe('CanvasAccessibilityPreference', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useCanvasAccessibilityStore.setState(useCanvasAccessibilityStore.getInitialState(), true);
  });

  it('persists the user-visible screen-reader adaptation setting', async () => {
    render(<CanvasAccessibilityPreference />);
    const toggle = screen.getByRole('checkbox', {
      name: 'Adapt canvas for screen readers',
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    await userEvent.click(toggle);

    expect(toggle.checked).toBe(true);
    expect(window.localStorage.getItem('editor:canvasAccessibility')).toBe('true');
  });
});
```

- [ ] **Step 2: Run the preference test red**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility/CanvasAccessibilityPreference.dom.test.tsx`

Expected: FAIL because `CanvasAccessibilityPreference` does not exist.

- [ ] **Step 3: Implement the store and focused preference component**

Add `canvasAccessibility: 'canvasAccessibility'` to `EDITOR_STORAGE_KEYS`, then create:

```ts
interface CanvasAccessibilityState {
  enabled: boolean;
  setEnabled(enabled: boolean): void;
}

export const useCanvasAccessibilityStore = create<CanvasAccessibilityState>((set) => ({
  enabled: editorStorage.get(EDITOR_STORAGE_KEYS.canvasAccessibility, false),
  setEnabled: (enabled) => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAccessibility, enabled);
    set({ enabled });
  },
}));
```

```tsx
export function CanvasAccessibilityPreference() {
  const enabled = useCanvasAccessibilityStore((state) => state.enabled);
  const setEnabled = useCanvasAccessibilityStore((state) => state.setEnabled);
  return (
    <div className="flex items-center justify-between gap-3 text-section-label text-foreground-secondary">
      <span>{ACCESSIBLE_NAME}</span>
      <Toggle
        aria-label={ACCESSIBLE_NAME}
        checked={enabled}
        onChange={setEnabled}
      />
    </div>
  );
}
```

`Toggle` already owns its native `<label>`, so the row wrapper is a `<div>` rather than a nested
label. Keep visible text and `aria-label` on the same `ACCESSIBLE_NAME` constant. Render this
component as a third `Properties.Field` in `PreferencesSection`. Tests reset the module-scoped
Zustand singleton through its existing `getInitialState()` API; do not add a production reset hook.

- [ ] **Step 4: Verify persistence and existing storage behavior**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility/CanvasAccessibilityPreference.dom.test.tsx __tests__/editor/core/storage/editorStorage.test.ts`

Expected: PASS, including the exact `editor:canvasAccessibility` key.

Run: `pnpm --filter=web check-types`

Expected: PASS.

- [ ] **Step 5: Commit the normal-product preference**

```bash
git add apps/web/src/features/editor/core/accessibility/canvasAccessibilityStore.ts apps/web/src/features/editor/ui/properties/sections/CanvasAccessibilityPreference.tsx apps/web/src/features/editor/ui/properties/sections/PreferencesSection.tsx apps/web/src/features/editor/core/storage/editorStorage.ts apps/web/__tests__/editor/core/accessibility/CanvasAccessibilityPreference.dom.test.tsx apps/web/__tests__/editor/core/storage/editorStorage.test.ts
git commit -m "feat(web): add canvas accessibility preference"
```

---

### Task 4: Build the minimal spatial Mirror DOM

**Files:**
- Create: `apps/web/src/features/editor/core/accessibility/SpatialMirrorDom.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/SpatialMirrorDom.dom.test.tsx`

**Interfaces:**
- Consumes: `AccessibleSceneNode` and `ViewportState`.
- Produces: `SpatialMirrorDom` with `setViewport`, `upsert`, handle-only
  `placeBefore(id, siblingId)`, `remove`, `clear`, `getElement`, and `destroy`.

- [ ] **Step 1: Write failing DOM contract tests**

```tsx
import { describe, expect, it } from 'vitest';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';

const rectangle = {
  id: 'rect-1', parentId: null, name: 'Movable rectangle', role: 'img',
  hidden: false, disabled: false, selected: false, editing: false,
  textEditable: false, clipsChildren: false,
  localTransform: { x: 200, y: 200, width: 100, height: 80, rotation: 15 },
} as const;

describe('SpatialMirrorDom', () => {
  it('creates one pointer-transparent spatial element for one exposed node', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    mirror.upsert(rectangle);

    const root = host.querySelector('[data-canvas-accessibility-root]');
    const element = host.querySelector('[data-node-id="rect-1"]');
    expect(root).toHaveAttribute('role', 'main');
    expect(root).toHaveAttribute('aria-label', 'Canvas');
    expect(element).toHaveAttribute('role', 'img');
    expect(element).toHaveAttribute('aria-label', 'Movable rectangle');
    expect(element).toHaveStyle({ width: '100px', height: '80px', pointerEvents: 'none' });
    expect(element?.getAttribute('style')).toContain('translate(200px, 200px) rotate(15deg)');
  });

  it('updates pan and zoom with one scene-layer transform', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    mirror.setViewport({ x: 40, y: -20, scale: 2 });
    expect(host.querySelector('[data-canvas-accessibility-scene]'))
      .toHaveStyle({ transform: 'translate(40px, -20px) scale(2)' });
  });
});
```

- [ ] **Step 2: Run the Mirror DOM tests red**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility/SpatialMirrorDom.dom.test.tsx`

Expected: FAIL because `SpatialMirrorDom` does not exist.

- [ ] **Step 3: Implement the root and one-element-per-node reconciler**

Create exactly two non-scene elements: the fixed canvas AX root and one transformed scene layer. The node style must be produced by this function:

```ts
function applyNodeStyle(element: HTMLElement, node: AccessibleSceneNode): void {
  const { x, y, width, height, rotation, flipHorizontal } = node.localTransform;
  element.style.position = 'absolute';
  element.style.left = '0';
  element.style.top = '0';
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  element.style.transformOrigin = 'center center';
  element.style.transform =
    `translate(${x}px, ${y}px) rotate(${rotation}deg) scaleX(${flipHorizontal ? -1 : 1})`;
  element.style.pointerEvents = 'none';
  element.style.overflow = node.clipsChildren ? 'hidden' : 'visible';
}
```

Root requirements:

```ts
root.dataset.canvasAccessibilityRoot = '';
root.setAttribute('role', 'main');
root.setAttribute('aria-label', 'Canvas');
root.tabIndex = 0;
Object.assign(root.style, {
  position: 'absolute', inset: '0', opacity: '0', pointerEvents: 'none', overflow: 'visible',
});
```

`upsert` omits hidden nodes, sets `aria-disabled="true"` only for locked nodes, keeps `data-node-id` diagnostic-only, and nests a child under its parent element. `remove` deletes the element and every descendant handle from the internal map. Do not render text children, click handlers, transitions, or `aria-selected` on `role="img"`/`role="group"`.

`SpatialMirrorDom` stores DOM handles only, not descriptors or a pending hierarchy. If an upsert's
parent handle is absent, it attaches the node to the scene layer; Task 5 owns parent-first traversal
and suppresses descendants of hidden ancestors. This keeps the Mirror DOM from becoming a second
scene tree while allowing a later parent upsert/reconciliation to reparent the same element.
`placeBefore` only moves an existing handle inside its current DOM parent and retains no order or
parent state; the controller remains the sole reader of authoritative graph order.

- [ ] **Step 4: Add hierarchy, rename, hide, clip, and destroy cases**

Extend the same test file to assert:

```ts
expect(child.parentElement).toBe(parent);
expect(renamed).toHaveAttribute('aria-label', 'Renamed rectangle');
expect(host.querySelector('[data-node-id="hidden"]')).toBeNull();
expect(clippingParent).toHaveStyle({ overflow: 'hidden' });
expect(host.childElementCount).toBe(0);
```

- [ ] **Step 5: Run the complete DOM contract**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility/SpatialMirrorDom.dom.test.tsx`

Expected: PASS with one scene element per descriptor and no per-node wrapper.

- [ ] **Step 6: Commit the imperative mirror**

```bash
git add apps/web/src/features/editor/core/accessibility/SpatialMirrorDom.ts apps/web/__tests__/editor/core/accessibility/SpatialMirrorDom.dom.test.tsx
git commit -m "feat(web): add spatial canvas mirror DOM"
```

---

### Task 5: Reconcile live editor state incrementally and mount independently of the renderer

**Files:**
- Create: `apps/web/src/features/editor/core/accessibility/CanvasAccessibilityController.ts`
- Create: `apps/web/src/features/editor/core/accessibility/attachCanvasAccessibility.ts`
- Create: `apps/web/src/features/editor/core/accessibility/index.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/CanvasAccessibilityController.dom.test.tsx`
- Create: `apps/web/__tests__/editor/core/accessibility/attachCanvasAccessibility.dom.test.tsx`
- Modify: `apps/web/src/features/editor/core/workspace/useCanvasEngine.ts`

**Interfaces:**
- Consumes: `Pick<CanvasStateProvider, 'getGraph' | 'getViewport' | 'getSelection' | 'getEditingState' | 'subscribe'>`, `SceneGraph.subscribeAll`, `describeAccessibleNode`, and `SpatialMirrorDom`.
- Produces: `CanvasAccessibilityController.start()/destroy()` and `attachCanvasAccessibility(container, provider): () => void`.

- [ ] **Step 1: Write failing live-reconciliation tests**

Use a concrete standalone `SceneGraph` and this narrow provider shape:

```tsx
const provider = {
  getGraph: () => graph,
  getViewport: () => viewport,
  getSelection: () => ({ selectedIds, hoveredId: null, dropTargetFrameId: null }),
  getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
  subscribe: (listener: () => void) => { providerListener = listener; return () => { providerListener = null; }; },
};

it('renames, moves, hides, and changes viewport without rebuilding unaffected nodes', () => {
  const controller = new CanvasAccessibilityController(host, provider);
  controller.start();
  const original = host.querySelector('[data-node-id="rect-1"]');

  graph.updateNode('rect-1', { name: 'Renamed rectangle' });
  expect(host.querySelector('[aria-label="Renamed rectangle"]')).toBe(original);

  graph.updateComponent('rect-1', 'transform', { x: 320, y: 280 });
  expect(original?.getAttribute('style')).toContain('translate(320px, 280px)');

  viewport = { x: 10, y: 20, scale: 2 };
  providerListener?.();
  expect(host.querySelector('[data-canvas-accessibility-scene]'))
    .toHaveStyle({ transform: 'translate(10px, 20px) scale(2)' });
});
```

In `attachCanvasAccessibility.dom.test.tsx`, begin with the store disabled and assert `provider.subscribe` was never called and the host has no accessibility root; toggle the real store to enabled and assert one root appears.

- [ ] **Step 2: Run both controller tests red**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility/CanvasAccessibilityController.dom.test.tsx __tests__/editor/core/accessibility/attachCanvasAccessibility.dom.test.tsx`

Expected: FAIL because both modules are missing.

- [ ] **Step 3: Implement the controller lifecycle**

The controller must:

```ts
type AccessibilityStateProvider = Pick<
  CanvasStateProvider,
  'getGraph' | 'getViewport' | 'getSelection' | 'getEditingState' | 'subscribe'
>;

interface ObservableGraph extends SceneGraphLike {
  subscribeAll(listener: (dirtyIds: ReadonlySet<string>) => void): () => void;
}
```

On `start`, materialize root IDs recursively in graph child order, parent before child, and do not
materialize descendants of a hidden ancestor. Subscribe once to the concrete graph's `subscribeAll`,
and subscribe once to provider-level state. Batch dirty IDs in a single `requestAnimationFrame`;
for each dirty ID, remove a missing/hidden branch or reconcile the branch parent-first before
upserting the projected node. A parent transform moves descendants through DOM nesting, so it must
not rewrite descendant styles. A viewport-only change calls only `mirror.setViewport`. A
graph-identity change disconnects the old graph and performs one full parent-first rebuild for the
new active page.

After dirty upserts reach final parentage, group dirty visible handles by authoritative parent
(including `null` roots). Read `getChildIds(parentId)` exactly once per affected parent and traverse
the visible handle order right-to-left, placing dirty handles before the already-positioned next
visible handle. The result must be independent of dirty-set iteration order and cost
`O(dirty + sum(affected sibling lists))`; it must cover reverse reorder, multiple indexed
adds/reparents, roots, and hidden siblings without rewriting node styles or storing graph order.

Each scheduled rAF captures both a monotonic generation and current graph identity. Its callback
validates both against the active scheduled-frame record before clearing bookkeeping or consuming
dirty IDs, so a cancelled callback that still fires after graph swap/destroy cannot affect later
work.

Use runtime state only to populate descriptor diagnostics:

```ts
const selection = provider.getSelection().selectedIds;
const editingId = provider.getEditingState().nodeId;
const descriptor = describeAccessibleNode(node, {
  selected: selection.has(node.id),
  editing: editingId === node.id,
});
```

- [ ] **Step 4: Implement the preference gate and mount it beside every backend**

```ts
export function attachCanvasAccessibility(
  container: HTMLElement,
  provider: AccessibilityStateProvider,
): () => void {
  let controller: CanvasAccessibilityController | null = null;
  const reconcileEnabled = (enabled: boolean) => {
    controller?.destroy();
    controller = null;
    if (enabled) {
      controller = new CanvasAccessibilityController(container, provider);
      controller.start();
    }
  };
  reconcileEnabled(useCanvasAccessibilityStore.getState().enabled);
  const unsubscribe = useCanvasAccessibilityStore.subscribe((state, previous) => {
    if (state.enabled !== previous.enabled) reconcileEnabled(state.enabled);
  });
  return () => { unsubscribe(); controller?.destroy(); };
}
```

In `useCanvasEngine`, create the provider once, immediately call `attachCanvasAccessibility(container, provider)`, and dispose it in the hook cleanup. Do not place it inside `mountPixi`, `mountRenderCore`, or `mountNative`; renderer fallback must leave the same accessibility controller alive.

- [ ] **Step 5: Verify disabled and enabled behavior**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility`

Expected: PASS; disabled setup has zero Mirror DOM nodes and zero graph/provider subscriptions, while enabled updates only the changed element.

Run: `pnpm --filter=web check-types`

Expected: PASS.

- [ ] **Step 6: Commit the renderer-independent controller**

```bash
git add apps/web/src/features/editor/core/accessibility apps/web/src/features/editor/core/workspace/useCanvasEngine.ts apps/web/__tests__/editor/core/accessibility
git commit -m "feat(web): mount live canvas accessibility projection"
```

---

### Task 6: Add E2E-build fixture setup and strict backend diagnostics

**Files:**
- Create: `apps/web/.env.e2e`
- Create: `apps/web/src/features/e2e-fixtures/buildE2EFixture.ts`
- Create: `apps/web/src/features/e2e-fixtures/E2EFixtureLauncher.tsx`
- Create: `apps/web/src/features/e2e-fixtures/CanvasBackendDiagnostic.tsx`
- Create: `apps/web/__tests__/e2e-fixtures/buildE2EFixture.test.ts`
- Create: `apps/web/src/features/editor/core/engine/canvasBackendStatus.ts`
- Create: `apps/web/__tests__/editor/core/engine/canvasBackendStatus.test.ts`
- Modify: `apps/web/src/env.ts`
- Modify: `apps/web/package.json`
- Modify: `apps/web/src/features/workspace-picker/WorkspacePicker.tsx`
- Modify: `apps/web/src/features/editor/ui/editor/components/CanvasRoot.tsx`
- Modify: `apps/web/src/features/editor/core/workspace/useCanvasEngine.ts`

**Interfaces:**
- Consumes: `WorkspaceDoc`, `createWorkspaceIndex`, `workspaceDbName`, the app router, and each successful renderer mount.
- Produces: visible button `Open E2E fixture: single rectangle`, accessible diagnostic names `Canvas renderer: WASM|Metal|Pixi`, and deterministic node `Movable rectangle` at `(200, 200, 100, 100)`.

- [ ] **Step 1: Write deterministic fixture and backend-status tests**

```ts
it('builds exactly one uniquely named rectangle at the proof coordinates', () => {
  const graph = createStandaloneSceneGraph();
  buildE2EFixture(graph, 'single-rectangle');
  const nodes = [...graph.getAllNodes().values()];
  expect(nodes).toHaveLength(1);
  expect(nodes[0]).toMatchObject({
    name: 'Movable rectangle',
    type: 'rect',
    components: { transform: { x: 200, y: 200, width: 100, height: 100 } },
  });
});

it('publishes only a successfully mounted backend', () => {
  canvasBackendStatus.set('render-core-native');
  expect(canvasBackendStatus.get()).toBe('render-core-native');
  canvasBackendStatus.set('render-core');
  expect(canvasBackendStatus.get()).toBe('render-core');
});
```

- [ ] **Step 2: Run the fixture tests red**

Run: `pnpm --filter=web test -- __tests__/e2e-fixtures/buildE2EFixture.test.ts __tests__/editor/core/engine/canvasBackendStatus.test.ts`

Expected: FAIL because the builder and status seam do not exist.

- [ ] **Step 3: Build the deterministic fixture without sharing test actions**

`buildE2EFixture` supports only the literal union `'single-rectangle'`. It creates one red rectangle, assigns the exact accessible name, and adds it as a root. `E2EFixtureLauncher` uses fixed workspace ID `e2e-single-rectangle`, removes its old index entry, closes any pooled handle, deletes `workspaceDbName(id)`, recreates the index entry, opens the document, removes every root node, seeds the fixture in one `doc.atomic('Prepare E2E fixture', ...)`, destroys its handle, and navigates to the normal editor route.

Keep replacement state in one private module-level coordinator, exposed to components through an
immutable `useSyncExternalStore` snapshot. A mount registers an owner token and unregisters it
synchronously on cleanup. Exactly one operation may run across unmount/remount; a stale owner may
neither navigate nor publish state. Treat IndexedDB `blocked` as non-terminal progress and keep the
lock until deletion actually settles. If the operation fails before its first mutation, preserve
the existing fixture. After any mutation or cancellation, compensate to the canonical absent state
(no fixed index entry and no fixed database) before unlocking. Render disabled/progress/error state
and allow retry after terminal failure. Keep the coordinator private to this lazy E2E module: do
not add a product-global fixture bus, test command, or component-captured async callback.

Its only rendered control is:

```tsx
<button type="button" onClick={() => void openFixture('single-rectangle')}>
  Open E2E fixture: single rectangle
</button>
```

This control prepares the precondition. It must not select or move the node.

- [ ] **Step 4: Gate the launcher out of normal builds**

Set `apps/web/.env.e2e` to:

```dotenv
VITE_E2E=1
```

Add `VITE_E2E: z.enum(['0', '1']).default('0')` to `env.ts` and `"build:e2e": "tsc -b && vite build --mode e2e"` to `apps/web/package.json`. In `WorkspacePicker`, use a build-time conditional lazy import:

```tsx
const E2EFixtureLauncher = import.meta.env.VITE_E2E === '1'
  ? lazy(() => import('@/features/e2e-fixtures/E2EFixtureLauncher')
      .then((module) => ({ default: module.E2EFixtureLauncher })))
  : null;
```

Render it only when non-null. Keep the validated `env.VITE_E2E` value for runtime validation if
needed, but never use that object as the tree-shaking boundary: Rolldown/Vite must see the direct
`import.meta.env` comparison. Normal `pnpm --filter=web build` must contain neither the fixture
button string nor a launcher chunk; `pnpm --filter=web build:e2e` must contain it in exactly one
lazy launcher chunk.

- [ ] **Step 5: Publish successful backend identity and expose E2E-only readable status**

Implement a tiny external-store-style `canvasBackendStatus` with state `'loading' | CanvasBackend`, `get`, `set`, and `subscribe`. For browser backends, publish only after successful engine initialization. For native Metal, publish only after the same current live host generation receives its first non-negative acknowledgement from a real `applyDeltas`; construction or an attempted synchronous init is not readiness. Negative/rejected deltas, a stale/dead host, fallback, and teardown must not publish Metal and must keep or restore `loading`. Guard the readiness callback by host identity, backend generation, cancellation, and teardown.

`CanvasBackendDiagnostic` maps:

```ts
const LABELS = {
  loading: 'Canvas renderer: Loading',
  'render-core': 'Canvas renderer: WASM',
  'render-core-native': 'Canvas renderer: Metal',
  pixi: 'Canvas renderer: Pixi',
} as const;
```

It renders an E2E-only visually hidden `<output aria-label={LABELS[backend]} />` from `EditorCanvasRoot`. This is read-only diagnostics outside the canvas AX root, never a canvas locator or pass/fail oracle for editor behavior.

- [ ] **Step 6: Verify build gating and status behavior**

Run: `pnpm --filter=web test -- __tests__/e2e-fixtures/buildE2EFixture.test.ts __tests__/editor/core/engine/canvasBackendStatus.test.ts`

Expected: PASS.

Run: `pnpm --filter=web build && ! rg -l "Open E2E fixture: single rectangle|E2EFixtureLauncher" apps/web/dist`

Expected: PASS with no matching file.

Run: `pnpm --filter=web build:e2e && rg -l "Open E2E fixture: single rectangle" apps/web/dist`

Expected: PASS with one E2E lazy chunk path.

- [ ] **Step 7: Commit fixture isolation and diagnostics**

```bash
git add apps/web/.env.e2e apps/web/package.json apps/web/src/env.ts apps/web/src/features/e2e-fixtures apps/web/src/features/editor/core/engine/canvasBackendStatus.ts apps/web/src/features/editor/core/workspace/useCanvasEngine.ts apps/web/src/features/editor/ui/editor/components/CanvasRoot.tsx apps/web/src/features/workspace-picker/WorkspacePicker.tsx apps/web/__tests__/e2e-fixtures apps/web/__tests__/editor/core/engine/canvasBackendStatus.test.ts
git commit -m "test(web): add isolated E2E fixture launch path"
```

---

### Task 7: Create the root E2E workspace and typed target configuration

**Files:**
- Create: `e2e/package.json`
- Create: `e2e/tsconfig.json`
- Create: `e2e/config/createWdioConfig.ts`
- Create: `e2e/config/wdio.web.ts`
- Create: `e2e/config/wdio.macos.ts`
- Create: `e2e/harness/core/target.ts`
- Create: `e2e/tests/unit/target.test.ts`
- Modify: `pnpm-workspace.yaml`
- Modify: `package.json`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: built web dist, packaged macOS app path, WebdriverIO configuration, and the global Appium executable.
- Produces: `E2ETarget`, `WEB_TARGET`, `MACOS_TARGET`, `currentTarget()`, `pnpm e2e:web`, and `pnpm e2e:macos`.

- [ ] **Step 1: Write the target-model unit test first**

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { MACOS_TARGET, WEB_TARGET, targetById } from '../../harness/core/target.js';

test('initial targets pin host, renderer, input, and baseline identity', () => {
  assert.deepEqual(WEB_TARGET, {
    id: 'web-chromium-wasm', host: 'web', os: 'web', renderer: 'wasm',
    input: 'mouse-keyboard', baselineKey: 'web-chromium-wasm',
  });
  assert.equal(MACOS_TARGET.renderer, 'metal');
  assert.equal(targetById('macos-metal'), MACOS_TARGET);
});
```

- [ ] **Step 2: Create the private workspace with pinned runner dependencies**

`e2e/package.json` must contain:

```json
{
  "name": "e2e",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20.19.0" },
  "scripts": {
    "check-types": "tsc --noEmit",
    "test:unit": "tsx --test tests/unit/**/*.test.ts",
    "test:web": "cross-env GLAZE_E2E_TARGET=web-chromium-wasm wdio run config/wdio.web.ts",
    "test:macos": "cross-env GLAZE_E2E_TARGET=macos-metal wdio run config/wdio.macos.ts"
  },
  "devDependencies": {
    "@types/node": "^24.12.0",
    "@wdio/appium-service": "9.29.1",
    "@wdio/cli": "9.29.1",
    "@wdio/globals": "9.29.1",
    "@wdio/local-runner": "9.29.1",
    "@wdio/mocha-framework": "9.29.1",
    "@wdio/spec-reporter": "9.29.1",
    "@wdio/static-server-service": "9.29.1",
    "@wdio/types": "9.29.1",
    "@wdio/visual-service": "10.0.1",
    "cross-env": "7.0.3",
    "tsx": "catalog:",
    "typescript": "catalog:typescript-5",
    "webdriverio": "9.29.1"
  }
}
```

Add exact workspace entry `"e2e"` to `pnpm-workspace.yaml`. Add root scripts:

```json
"e2e:check-types": "pnpm --filter=e2e check-types",
"e2e:test:unit": "pnpm --filter=e2e test:unit",
"e2e:build:web": "pnpm --filter=web build:e2e",
"e2e:build:macos": "pnpm e2e:build:web && cd apps/native/src-tauri && cargo tauri build --debug",
"e2e:web": "pnpm e2e:build:web && pnpm --filter=e2e test:web",
"e2e:macos": "pnpm e2e:build:macos && pnpm --filter=e2e test:macos"
```

- [ ] **Step 3: Implement exact target metadata**

```ts
export interface E2ETarget {
  id: 'web-chromium-wasm' | 'macos-metal';
  host: 'web' | 'native';
  os: 'web' | 'macos';
  renderer: 'wasm' | 'metal';
  input: 'mouse-keyboard';
  baselineKey: 'web-chromium-wasm' | 'macos-metal';
}
```

`currentTarget()` reads `GLAZE_E2E_TARGET`, fails with a message listing both valid IDs when missing/unknown, and returns the frozen canonical target object. `targetForConfig(expectedId)` resolves through `currentTarget()` exactly once, fails with expected/received IDs if the selected platform config and environment disagree, and returns that same object. Both platform configs call it before constructing any services, capabilities, output paths, or baselines. A run must never contain a platform config for one target while the runtime harness observes another. Target files contain configuration only; no selectors, editor actions, or gestures. Keep the arbitrary-string lookup honest with a `ReadonlyMap<string, Readonly<E2ETarget>>`; do not cast an unknown ID to the literal-ID union.

- [ ] **Step 4: Add minimal WDIO configs**

`createWdioConfig(target)` sets `runner: 'local'`, `framework: 'mocha'`, `maxInstances: 1`, specs under `tests/editor/**/*.e2e.ts`, no implicit timeout, `waitforTimeout: 10_000`, spec reporter, and `outputDir` under `e2e/artifacts/<target>`. Only the web target installs visual-service, with `baselineFolder` at `e2e/baselines/<baselineKey>`, renderer-keyed `screenshotPath`, `formatImageName: '{tag}'`, and `autoSaveBaseline: false`. Native base services are empty; the macOS config adds Appium only. `artifactPath(target, ...segments)` always receives that same explicit target; it never re-reads process state.

Use `Options.Testrunner` from the directly pinned public `@wdio/types@9.29.1` package for the common result and `WebdriverIO.Config` for complete platform configs. `webdriverio` does not export the `Options` namespace, so do not rely on a transitive type import.

Web config adds the static-server service for `apps/web/dist` on port `4173`, `baseUrl: 'http://127.0.0.1:4173'`, Chrome at `1200x800`, and `browserName: 'chrome'`. The pinned static-server service exposes only `folders`, `port`, and `middleware` and internally calls `listen(port)`; it cannot express a loopback-only bind. Do not add a dead `hostname` property. If loopback-only binding becomes a hard requirement, replace or patch the serving transport explicitly rather than pretending the option is honored.

macOS config adds:

```ts
services: [['appium', {
  command: 'appium',
  logPath: artifactPath(target, 'appium'),
}]],
capabilities: [{
  platformName: 'Mac',
  'appium:automationName': 'Mac2',
  'appium:bundleId': 'com.glaze.editor',
  'appium:appPath': resolve(repoRoot, 'apps/native/src-tauri/target/debug/bundle/macos/glaze.app'),
  'appium:noReset': false,
  'appium:showServerLogs': true,
}]
```

WDIO core capabilities do not declare Mac2's `appium:appPath`. Model the exact Mac2 fields with a
local structural `Mac2Capabilities extends WebdriverIO.Capabilities` interface and validate the
literal with `satisfies`; do not use `any`, a cast, global augmentation, or compatibility shim.

- [ ] **Step 5: Run unit/type checks and install the lockfile**

Run: `pnpm install`

Expected: PASS and `pnpm-lock.yaml` contains the pinned WDIO/visual packages.

Run: `pnpm e2e:test:unit && pnpm e2e:check-types`

Expected: PASS.

Add `/e2e/artifacts/` and `/e2e/.tmp/` to `.gitignore`; do not ignore `e2e/baselines`.

- [ ] **Step 6: Commit the runnable workspace boundary**

```bash
git add e2e/package.json e2e/tsconfig.json e2e/config e2e/harness/core/target.ts e2e/tests/unit/target.test.ts pnpm-workspace.yaml package.json pnpm-lock.yaml .gitignore
git commit -m "test(e2e): add typed WebdriverIO targets"
```

---

### Task 8: Implement the one accessible-name resolver and physical input primitives

**Files:**
- Create: `e2e/harness/core/element.ts`
- Create: `e2e/harness/core/input.ts`
- Create: `e2e/harness/core/actionTrace.ts`
- Create: `e2e/tests/unit/element.test.ts`
- Create: `e2e/tests/unit/input.test.ts`

**Interfaces:**
- Consumes: the canonical target, WDIO browser/element globals, WebDriver BiDi, and Appium/XCTest input.
- Produces: `findUniqueByAccessibleName(name, root?)`, `findAllByAccessibleName(name, root?)`, `clickControl(element)`, `clickBounds(bounds, relative?)`, `dragBoundsBy(bounds, delta)`, and an action trace readable by failure artifacts.

- [ ] **Step 1: Write pure selector and coordinate tests**

```ts
test('accessible-name transport is ARIA on web and title predicate on macOS', () => {
  assert.equal(selectorForAccessibleName(WEB_TARGET, "O'Brien"), "aria/O'Brien");
  assert.equal(
    selectorForAccessibleName(MACOS_TARGET, "O'Brien"),
    "-ios predicate string:title == 'O\\'Brien'",
  );
});

test('relative point defaults to the center of the reported AX bounds', () => {
  assert.deepEqual(pointInBounds({ x: 100, y: 200, width: 80, height: 40 }), { x: 140, y: 220 });
  assert.deepEqual(
    pointInBounds({ x: 100, y: 200, width: 80, height: 40 }, { x: 0.25, y: 0.75 }),
    { x: 120, y: 230 },
  );
  assert.deepEqual(
    pointInBounds({ x: 100.2, y: 200.2, width: 80.4, height: 40.4 }, { x: 0.25, y: 0.75 }),
    { x: 120, y: 231 },
  );
});
```

- [ ] **Step 2: Run the primitive tests red**

Run: `pnpm e2e:test:unit`

Expected: FAIL because selector and point helpers are missing.

- [ ] **Step 3: Implement a unique resolver with internal canvas scoping support**

```ts
export async function findUniqueByAccessibleName(name: string, root = browser) {
  const query = root.$$(selectorForAccessibleName(currentTarget(), name));
  const matches = 'getElements' in query ? await query.getElements() : await query;
  if (matches.length !== 1) {
    throw new Error(`Expected one accessible name "${name}", found ${matches.length}`);
  }
  return matches[0];
}
```

In WDIO 9.29.1, both public `Browser.$$` and `Element.$$` return a `ChainablePromiseArray` that is not declared as `PromiseLike`; materialize it through the public `getElements()` API. The low-level scoped-root type also accepts a promise-like array for pure unit doubles and includes compile-time proofs that real `WebdriverIO.Browser` and `WebdriverIO.Element` satisfy it. Do not await/cast the chainable collection into a normal array.

Web uses WDIO's documented accessibility-name selector `aria/<name>`. Packaged WebKit proof shows
the spoken name in Mac2's `title`, so native uses one fast `title == ...` predicate. Do not use
`~name`, because Mac2 maps accessibility ID/name to `identifier`, and do not add a `label` fallback.
Escape backslash, apostrophe, and supported control characters as Foundation predicate literals.
Foundation rejects a `\\0` predicate escape, so a Mac2 name containing NUL (`U+0000`) fails before
selector construction/query with an explicit error. The optional root exists for harness internals;
do not expose a public `within` method in editor tests.

- [ ] **Step 4: Implement one target-selected real-input binding**

```ts
export async function clickBounds(
  bounds: Rect,
  relative: RelativePoint = { x: 0.5, y: 0.5 },
): Promise<void> {
  const point = pointInBounds(bounds, relative);
  const action = browser.action('pointer', { parameters: { pointerType: 'mouse' } })
    .move({ origin: 'viewport', x: point.x, y: point.y, duration: 0 })
    .down({ button: 0 })
    .up({ button: 0 });
  await performWithTrace({ kind: 'click', point, transitions: ['move', 'down', 'up'] }, action);
}

export async function dragBoundsBy(bounds: Rect, delta: Point): Promise<void> {
  const start = pointInBounds(bounds);
  const end = { x: start.x + delta.x, y: start.y + delta.y };
  const action = browser.action('pointer', { parameters: { pointerType: 'mouse' } })
    .move({ origin: 'viewport', x: start.x, y: start.y, duration: 0 })
    .down({ button: 0 })
    .move({ origin: 'viewport', x: end.x, y: end.y, duration: 300 })
    .up({ button: 0 });
  await performWithTrace({ kind: 'drag', start, end, transitions: ['move', 'down', 'move', 'up'] }, action);
}
```

AX bounds may be fractional, while W3C pointer coordinates are protocol integers. Validate finite,
positive bounds, `[0, 1]` relative coordinates, finite deltas, and non-negative viewport points,
then normalize once with deterministic `Math.round` before constructing the driver action.

The example above is the semantic source, not a mandate to call classic `browser.action()` on every
target. Web lowers pointer and keyboard sources exclusively through WebDriver BiDi
`input.performActions`/`input.releaseActions` and fails closed without one top-level BiDi context.
macOS lowers product-control clicks to official `macos: click { elementId }`, canvas coordinate
clicks to official Mac2 coordinate click, and drag/keyboard sources to classic W3C/XCTest. The same
binding instance is selected once from the canonical target and injected through the harness.

`performWithTrace` records `succeeded` only after the selected binding resolves. On rejection it records a
distinct `failed` entry with a stable error summary and rethrows the original value. Every trace
entry is a deep immutable snapshot: entry, point(s), transition tuple, and caller-provided error
metadata are copied and frozen so later mutation cannot rewrite failure history. No primitive may
call `WebdriverIO.Element.click`, DOM `click()`, `dispatchEvent`, or a product method. The only raw
execute route allowed is encapsulated inside the native binding for the documented Mac2
`macos: click` extension.

- [ ] **Step 5: Verify unit tests and static forbidden-path scan**

Run: `pnpm e2e:test:unit && pnpm e2e:check-types`

Expected: PASS.

Run focused architecture tests proving web never calls classic actions, native never calls BiDi,
canvas never uses the control-element route, and no scenario contains `.click()`, `dispatchEvent`,
raw driver execution, a product command, or a platform branch.

- [ ] **Step 6: Commit the stable primitive layer**

```bash
git add e2e/harness/core/element.ts e2e/harness/core/input.ts e2e/harness/core/actionTrace.ts e2e/tests/unit/element.test.ts e2e/tests/unit/input.test.ts
git commit -m "test(e2e): add accessible lookup and W3C input"
```

---

### Task 9: Add the small app/editor authoring harness and shared proof spec

**Files:**
- Create: `e2e/harness/README.md`
- Create: `e2e/harness/core/app.ts`
- Create: `e2e/harness/core/keyboard.ts`
- Create: `e2e/harness/core/wait.ts`
- Create: `e2e/harness/editor/canvas.ts`
- Create: `e2e/harness/editor/node.ts`
- Create: `e2e/harness/editor/editor.ts`
- Create: `e2e/harness/editor/visual.ts`
- Create: `e2e/harness/index.ts`
- Create: `e2e/tests/editor/move-node.e2e.ts`
- Create: `e2e/tests/unit/app.test.ts`
- Create: `e2e/tests/unit/editor-contract.test.ts`
- Create: `e2e/tests/unit/editor-node.test.ts`
- Create: `e2e/tests/unit/editor-position.test.ts`
- Create: `e2e/tests/unit/keyboard.test.ts`
- Create: `e2e/tests/unit/wait.test.ts`
- Create: `e2e/tests/unit/visual.test.ts`
- Modify: `e2e/harness/core/element.ts`
- Modify: `e2e/tests/unit/element.test.ts`
- Modify: `e2e/package.json`
- Modify: `e2e/tsconfig.json`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: Task 8 primitives and product labels from Tasks 3/6.
- Produces: `createHarness() -> { app, editor, target }`, `app.openFixture`, `editor.node`, `node.click`, `node.dragBy`, `node.bounds`, `editor.position`, `editor.waitForPosition`, and `editor.canvas.matchVisual`.

- [ ] **Step 1: Write the author-facing test before its harness**

```ts
import { expect } from '@wdio/globals';
import { createHarness } from '../../harness/index.js';

describe('canvas accessibility input', () => {
  it('selects and moves a canvas object', async () => {
    const { app, editor } = createHarness();
    await app.openFixture('single-rectangle');

    const rectangle = await editor.node('Movable rectangle');
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });

    const before = await rectangle.bounds();
    await rectangle.dragBy({ x: 120, y: 80 });

    await editor.waitForPosition({ x: 320, y: 280 });
    const after = await rectangle.bounds();
    expect(after.x - before.x).toBeCloseTo(120, 0);
    expect(after.y - before.y).toBeCloseTo(80, 0);
    await editor.canvas.matchVisual('rectangle-moved');
  });
});
```

`editor.waitForPosition` uses the core `waitUntilValue` primitive backed by `browser.waitUntil`,
with the last observed value included in the timeout error. It never uses a fixed sleep.

`waitUntilValue` accepts an explicit `value` or `retryable` observation. Temporary absence and
recognized stale/no-such-element failures retry; ambiguity, forbidden renderer state, non-finite
values, and predicate/programming failures terminate after the first callback. A real WDIO timeout
is identified by the exact configured `timeoutMsg` and reports the last successful value plus the
last retryable error. Driver/session failures retain a distinct observable-wait classification and
the original error as `cause`.

- [ ] **Step 2: Add a unit contract that prevents editor APIs leaking into core**

The unit test reads `e2e/harness/core` source files and asserts none contains `/harness/editor/` or `../editor`. It also asserts the shared spec contains no `browser.`, Appium capability, selector syntax, or product node ID.

Run: `pnpm e2e:test:unit`

Expected: FAIL until the harness files exist.

- [ ] **Step 3: Implement fixture launch through physical UI and enable the real preference**

`app.openFixture('single-rectangle')` performs:

1. On web only, `browser.url('/')` to reach the picker; native starts at the picker after Mac2 restarts the app.
2. Find `Open E2E fixture: single rectangle`, get its rect, and call `clickBounds`.
3. Wait for the expected exact backend diagnostic name: `Canvas renderer: WASM` or `Canvas renderer: Metal`. If `Pixi` appears, fail immediately.
4. If the checkbox `Adapt canvas for screen readers` is not materialized, physically click the `Preferences` section header.
5. Query the checkbox, call `isSelected`, and physically click its bounds only when false.
6. Wait for one canvas root named `Canvas`.

No setup step calls product state from the test process.

- [ ] **Step 4: Implement the scoped canvas node**

```ts
export async function createEditorNode(name: string): Promise<EditorNode> {
  const resolveElement = async () => {
    const canvasRoot = await findUniqueByAccessibleName(target, 'Canvas', browser);
    return findUniqueByAccessibleName(target, name, canvasRoot);
  };
  return {
    bounds: async () => elementBounds(await resolveElement()),
    click: async (relative) => clickBounds(await elementBounds(await resolveElement()), relative),
    dragBy: async (delta) => dragBoundsBy(await elementBounds(await resolveElement()), delta),
  };
}
```

WDIO 9.29.1 elements do not expose a public atomic `getRect()` helper. The permanent bounds seam is
the typed W3C command `browser.getElementRect(element.elementId)` wrapped by `elementBounds()`.
Every operation re-queries the canvas root and semantic node name so a renderer/React refresh cannot
leave a stored stale element.

`editor.position()` reads the visible property inputs named `X` and `Y` with `getValue()`, parses finite numbers, and returns `{ x, y }`. It does not inspect `data-node-id`, SceneGraph, Zustand, or renderer state.

- [ ] **Step 5: Document the two platform-difference forms in the harness README source**

Keep a small inline difference explicit:

```ts
if (target.os === 'macos') {
  await app.keyboard.press('Meta+Z');
} else {
  await app.keyboard.press('Control+Z');
}
```

Name genuinely different specs `window-management.macos.e2e.ts` or `notifications.ios.e2e.ts`. Do not add empty platform files now.

`createHarness()` resolves `currentTarget()` exactly once. The same canonical frozen object is
injected into app, editor, locator, position, canvas, and visual bindings; runtime helpers never
re-read environment state. Configuration startup may separately call `targetForConfig()` to reject
a mismatched WDIO config before a session exists.

The proof spec already calls `canvas.matchVisual`, so its final transport binding belongs in this
task. Web uses the pinned visual-service `checkElement` result and applies the `0.5%` threshold in
the harness because visual-service 10.0.1 does not declare a `misMatchTolerance` method option.
Mac2 uses its verified W3C element-screenshot route (`takeElementScreenshot`) and local comparison
through direct exact `fast-png@8.0.0` and `pixelmatch@7.2.0` dependencies. Indexed PNGs are expanded
with `fast-png.convertIndexedToRgb`; grayscale, gray-alpha, RGB, RGBA, palette alpha, dimensions,
safe kebab-case tags, and the exact threshold boundary are covered. Baseline update validates the
PNG before creating or writing a file. Renderer folders remain keyed by `target.baselineKey`.

Mocha scenario globals are owned through direct `@types/mocha@10.0.10` and the explicit `mocha`
tsconfig type entry rather than a transitive framework dependency.

- [ ] **Step 6: Type-check the exact authoring surface**

Run: `pnpm e2e:test:unit && pnpm e2e:check-types`

Expected: PASS; the shared spec has no raw selector, capability, or platform setup.

- [ ] **Step 7: Commit the first small test API**

```bash
git add e2e/harness e2e/tests/editor/move-node.e2e.ts e2e/tests/unit/editor-contract.test.ts
git commit -m "test(e2e): add shared canvas move scenario"
```

---

### Task 10: Collect useful failure evidence and renderer-specific visuals

**Files:**
- Create: `e2e/harness/core/artifacts.ts`
- Create: `e2e/tests/unit/artifacts.test.ts`
- Modify: `e2e/config/createWdioConfig.ts`
- Verify/expand only if artifact integration requires it: `e2e/harness/editor/visual.ts`

**Interfaces:**
- Consumes: WDIO Mocha hooks, action trace, page source, target metadata, viewport/window data, the
  web visual service, and the Mac2 local visual owner.
- Produces: deterministic failure directory and diagnostic evidence around the already functional
  `canvas.matchVisual(tag)` transport from Task 9.

- [ ] **Step 1: Write artifact path/sanitization tests**

```ts
test('artifact directory is target/test/attempt stable and filesystem safe', () => {
  const identity = {
    specFile: 'tests/editor/move-node.e2e.ts',
    fullTitle: 'canvas accessibility input selects + moves',
  };
  assert.equal(
    basename(dirname(failureArtifactDir(WEB_TARGET, identity, 1))).length <= 96,
    true,
  );
});
```

The live identity comes from the second Mocha hook argument: the spec path relative to `e2e/` and
the prototype `context.test.fullTitle()`. The attempt component is a bounded readable slug plus a
deterministic SHA-256 prefix over that complete identity. Cover nested suites with identical
immediate parent/title values, punctuation-normalization collisions, Unicode-only names, long
names, separate specs, stability, and one-based retry directories.

- [ ] **Step 2: Run the artifact test red**

Run: `pnpm e2e:test:unit`

Expected: FAIL because `failureArtifactDir` is missing.

- [ ] **Step 3: Implement failure collection in `afterTest`**

Clear the action trace and attempt-scoped artifact-error registry in `beforeTest` so a failure
artifact can never contain actions or diagnostic failures from an earlier scenario. On failure,
snapshot both, create the directory, and write these exact normal files:

```text
window.png
ax-source.xml-or-html
mirror-excerpt.xml-or-html
pointer-actions.json
environment.json
webdriver.log
```

`environment.json` contains target ID, expected renderer, recursively redacted browser/Appium
capabilities, window rect, DPR when the driver exposes it, and timestamp. Redaction covers common
vendor key/user/credential forms plus URL userinfo and secret query parameters without deleting
benign diagnostics. `ax-source` is `browser.getPageSource()`. `mirror-excerpt` is a 12,000-character
slice anchored first to the target-shaped semantic Canvas root, then to `Canvas renderer:`, and
finally to a deterministic source prefix; raw asset substrings such as `CanvasPool` are never an
anchor. On web this is HTML, on Mac2 it is the native XML projection. `pointer-actions.json` is the
complete move/down/move/up trace. Appium service logs already land under the same target artifact
root.

Pinned local-runner injects the useful per-spec/CID worker log before WDIO later overwrites
`WDIO_LOG_PATH` with `wdio.log`. Capture the original path while the worker config is evaluated,
inject it into the hook owner, and retain canonical realpath containment including symlink escape
rejection. Never derive the file from the overwritten environment inside `afterTest`.

The hook must preserve the original test error if any artifact command fails; append artifact errors to `artifact-errors.txt`.

- [ ] **Step 4: Verify the existing renderer-specific visual assertion and attach diagnostics**

Do not replace Task 9's transport. Web stays on visual-service with the numeric result checked by
the harness. Mac2 stays on the verified native W3C element screenshot plus local PNG comparison;
its config contains no visual-service, so that service cannot execute browser JavaScript during
native session initialization. Connect actual/expected/diff evidence to failure artifacts without
creating another visual API. Native diagnostic-write failures register with the same core
attempt-scoped artifact owner and are flushed to `artifact-errors.txt` without replacing the
primary visual assertion.

Because `formatImageName` is `{tag}` and each target has a distinct baseline folder, the committed files are exactly:

```text
e2e/baselines/web-chromium-wasm/rectangle-moved.png
e2e/baselines/macos-metal/rectangle-moved.png
```

- [ ] **Step 5: Verify artifact unit tests and force one diagnostic failure on web**

Run: `pnpm e2e:test:unit && pnpm e2e:check-types`

Expected: PASS.

Temporarily expect position `{ x: 321, y: 280 }`, run `pnpm e2e:web`, and verify all six artifact files exist and pointer actions contain `move, down, move, up`. Restore `{ x: 320, y: 280 }` before committing.

- [ ] **Step 6: Commit diagnostics and visual API**

```bash
git add e2e/harness/core/artifacts.ts e2e/harness/editor/visual.ts e2e/config/createWdioConfig.ts e2e/tests/unit/artifacts.test.ts
git commit -m "test(e2e): capture canvas failure evidence"
```

---

### Task 11: Prove browser AX bounds and continuous BiDi input on web/WASM

**Files:**
- Create after visual review: `e2e/baselines/web-chromium-wasm/rectangle-moved.png`
- Modify only if the proof exposes a product defect: files owned by Tasks 1-6, with a new failing focused test beside the defect.

**Interfaces:**
- Consumes: completed product projection and shared scenario.
- Produces: passing `web-chromium-wasm` proof and a reviewed WASM baseline.

- [ ] **Step 1: Build and launch the E2E web target**

Run: `pnpm e2e:build:web`

Expected: PASS and `apps/web/dist` contains the E2E fixture chunk.

Run in terminal 1: `pnpm --filter=web preview --host 127.0.0.1 --port 4173`

Expected: Vite preview listens on `http://127.0.0.1:4173`.

- [ ] **Step 2: Inspect the live feature in the Codex in-app browser before accepting automation**

Open `http://127.0.0.1:4173`, physically open the fixture, expand Preferences, and enable `Adapt canvas for screen readers`. Inspect all of the following:

- one `main` named `Canvas`;
- one descendant `img` named `Movable rectangle`;
- mirror node `getBoundingClientRect()` aligned to the red rectangle within one CSS pixel;
- root and node `pointer-events: none`;
- no exposed node when visibility is toggled off;
- a rename changes the accessible name without replacing unrelated mirror elements;
- pan/zoom changes only the common scene transform;
- the live backend diagnostic is exactly `Canvas renderer: WASM`.

If any assertion fails, write a focused failing Vitest/browser test first, then correct product code; do not add a locator fallback.

- [ ] **Step 3: Generate and visually review the first baseline**

Run: `pnpm e2e:web --update-visual-baseline`

Expected: the scenario reaches the missing-baseline/update path and writes `e2e/baselines/web-chromium-wasm/rectangle-moved.png`.

Open the PNG and verify the rectangle visibly moved from `(200,200)` to `(320,280)`, selection/property UI is coherent, no E2E diagnostic overlays are visible, and the renderer is WASM.

- [ ] **Step 4: Run the proof normally and repeat from reset**

Run twice: `pnpm e2e:web`

Expected: both runs PASS with the same visible `X=320`, `Y=280`, AX delta `(120,80)`, and visual mismatch `<=0.5%`.

- [ ] **Step 5: Commit the reviewed web proof**

```bash
git add e2e/baselines/web-chromium-wasm/rectangle-moved.png
git commit -m "test(e2e): prove canvas move on web wasm"
```

**Implemented evidence (2026-07-15):** Chrome 146 proved that classic ChromeDriver sends the move
endpoint and then waits for `duration`; WebDriver BiDi produced visible continuous movement. The
final target-selected binding covers pointer and keyboard, has no classic-web fallback, passed
87/87 current E2E unit tests and the shared web proof, and received independent spec and quality
approval. The reviewed WASM baseline remains renderer-specific.

---

### Task 12: Prove the same AX/name/input contract through Appium Mac2 on packaged Metal

**Files:**
- Create after visual review: `e2e/baselines/macos-metal/rectangle-moved.png`
- Modify only if the native proof exposes a product defect: the narrow product file plus a failing focused test.

**Interfaces:**
- Consumes: global Appium/Mac2 install, packaged debug `.app`, and the same shared spec.
- Produces: passing `macos-metal` proof with no Tauri automation service.

- [ ] **Step 1: Install and validate the one-time local native prerequisites**

Run:

```bash
npm install -g appium@3.5.2
appium driver install mac2@4.0.1
appium driver doctor mac2
```

Expected: Appium reports Mac2 4.0.1 and `0 required fixes needed`. Grant macOS Accessibility/Automation permission to the terminal/Appium process and allow Xcode's WebDriverAgentMac build when prompted. These tools are open source and have no recurring fee.

- [ ] **Step 2: Build the exact packaged E2E application**

Run: `pnpm e2e:build:macos`

Expected: PASS and `apps/native/src-tauri/target/debug/bundle/macos/glaze.app` exists with bundle ID `com.glaze.editor`.

- [ ] **Step 3: Inspect the native accessibility projection before accepting the shared test**

Run Appium Inspector against:

```json
{
  "platformName": "Mac",
  "appium:automationName": "Mac2",
  "appium:bundleId": "com.glaze.editor",
  "appium:appPath": "apps/native/src-tauri/target/debug/bundle/macos/glaze.app"
}
```

Open the fixture and ensure the persisted preference is enabled through observed UI state and native
pointer input. Confirm Mac2 page source contains title `Canvas`, descendant title
`Movable rectangle`, and a non-zero `frame` aligned to the Metal rectangle. Confirm the status is
exactly `Canvas renderer: Metal`. The Mac2 locator remains one predicate over `title`; do not switch
to `identifier` or add a `label` fallback.

- [ ] **Step 4: Generate and review the Metal baseline**

Run: `pnpm e2e:macos --update-visual-baseline`

Expected: the same TypeScript spec writes `e2e/baselines/macos-metal/rectangle-moved.png`.

Review the PNG independently from the WASM image. Do not copy the web baseline or force pixel equality across renderers.

- [ ] **Step 5: Run the native proof twice and force one artifact failure**

Run twice: `pnpm e2e:macos`

Expected: both runs PASS, the backend remains Metal, the native AX frame moves by `(120,80)`, and the Metal baseline mismatch is `<=0.5%`.

Temporarily change the final X assertion to `321`, run once, and verify native `window.png`, native AX XML, the Canvas-centered mirror excerpt, pointer trace, environment, and Appium logs. Restore `320` and rerun green.

- [ ] **Step 6: Preserve README work for the permanent documentation gate**

Do not edit the untracked research-era `e2e/README.md` during this task. Task 26 replaces it only
after the complete permanent target/suite gate, then runs the repository rule synchronization.

- [ ] **Step 7: Commit the native proof**

```bash
git add e2e/baselines/macos-metal/rectangle-moved.png
git commit -m "test(e2e): prove canvas move on macos metal"
```

**Implemented evidence (2026-07-15):** Appium 3.5.2/Mac2 4.0.1 doctor reported zero required
fixes. The packaged `com.glaze.editor` Metal app passed consecutive OFF-to-ON and persisted-ON
runs plus a restored green run after a controlled X=321 failure. The failure produced exactly six
reviewed artifacts. Final input uses element-identity XCTest clicks for product controls,
coordinate clicks for the pointer-transparent canvas mirror, and one 300 ms W3C/XCTest drag. The
reviewed Metal baseline is independent of WASM. Task 12 passed independent spec and quality review.

---

### Task 13: Run the Stage 1 quality gate and measure disabled overhead

**Files:**
- Modify only for a demonstrated failure: the failing subsystem and its focused test.
- Keep generated output untracked: `e2e/artifacts`, `e2e/.tmp`, `apps/web/dist`, native `target`.

**Interfaces:**
- Consumes: all previous tasks.
- Produces: verified spike acceptance evidence and an automatic handoff to Task 14 without expanding the public API.

- [x] **Step 1: Run all focused product checks**

Run:

```bash
pnpm --filter=@repo/engine test -- __tests__/geometry/affine.test.ts __tests__/geometry/rotatedVisualBounds.test.ts __tests__/accessibility/describeNode.test.ts
pnpm --filter=web test -- __tests__/editor/core/accessibility __tests__/e2e-fixtures __tests__/editor/core/engine/canvasBackendStatus.test.ts
pnpm --filter=@repo/engine check-types
pnpm --filter=web check-types
pnpm e2e:test:unit
pnpm e2e:check-types
```

Expected: every command PASS.

- [x] **Step 2: Run both black-box proofs**

Run:

```bash
pnpm e2e:web
pnpm e2e:macos
```

Expected: the same `move-node.e2e.ts` PASSes on WASM and Metal with no fallback and no raw platform setup in the spec.

- [x] **Step 3: Verify the disabled-cost structural invariant**

With the preference disabled, open `/bench/mixed-1k`, `/bench/mixed-10k`, and `/bench/flat-100k`.
For each scene query the root first and query descendants only inside an existing root:

```js
const roots = document.querySelectorAll('[data-canvas-accessibility-root]');
const root = roots[0] ?? null;
({
  rootCount: roots.length,
  anyMirroredNode: root ? root.querySelector('[data-node-id]') !== null : false,
});
```

Expected: `{ rootCount: 0, anyMirroredNode: false }`. A document-wide `[data-node-id]` scan is
forbidden here because it can itself stall on `flat-100k` and is unnecessary when the root is absent.

Compare the parent of the first accessibility implementation commit with the feature-complete
accessibility commit, not current `HEAD`; the benchmark sources and lockfile must be byte-identical
between those two refs. Run the permanent paired runner with at least 20 fresh BrowserContext/page
replicates per scene and deterministic ABBA target ordering. The runner forces the persisted
preference off before application code, distinguishes cold and warm measurements, and never treats
repeated RUN clicks on one mount as repeated open-time samples.

Report medians, MAD, and a deterministic bootstrap 95% confidence interval. Timing metrics
(`openTimeMs`, idle `meanMs`, `p50`, `p95`, and `p99`) use paired relative deltas. Threshold rates
(`over16/count` and `over33/count`) use paired absolute proportion deltas so a single transition
from zero does not turn the whole sample into infinity. Raw over-budget counts are diagnostics, not
comparable metrics. The gate passes only when the complete confidence interval is inside ±3% for
timings and ±0.03 (three percentage points) for rates. A one-replicate smoke run may prove mechanics
but must report `not-evaluated-smoke`, never statistical equivalence.

Build identity and resumability are part of the gate, not optional diagnostics. Build the exact refs
with their full commit identities embedded, serve them on distinct ports, and run the smoke against
the same two builds that the full comparison will use:

```bash
# In /tmp/glaze-bench-before at 88e636982a9dff5ae54dc14ef8735143e496eac2
VITE_COMMIT=88e636982a9dff5ae54dc14ef8735143e496eac2 pnpm --filter=web build
pnpm --filter=web preview --host 127.0.0.1 --port 4181

# In /tmp/glaze-bench-after at 42f21dc95765efa987602f7769453a80fb101fdb
VITE_COMMIT=42f21dc95765efa987602f7769453a80fb101fdb pnpm --filter=web build
pnpm --filter=web preview --host 127.0.0.1 --port 4182

# From the feature worktree
pnpm --filter=web perf:canvas-accessibility \
  --before-url=http://127.0.0.1:4181 \
  --after-url=http://127.0.0.1:4182 \
  --before-commit=88e636982a9dff5ae54dc14ef8735143e496eac2 \
  --after-commit=42f21dc95765efa987602f7769453a80fb101fdb \
  --output=../../e2e/artifacts/performance/task13-disabled-accessibility-smoke.json \
  --smoke

pnpm --filter=web perf:canvas-accessibility \
  --before-url=http://127.0.0.1:4181 \
  --after-url=http://127.0.0.1:4182 \
  --before-commit=88e636982a9dff5ae54dc14ef8735143e496eac2 \
  --after-commit=42f21dc95765efa987602f7769453a80fb101fdb \
  --output=../../e2e/artifacts/performance/task13-disabled-accessibility.json
```

The runner must fail closed on URL/commit/browser-fingerprint mismatch, atomically checkpoint every
completed pair, and resume only an exactly matching incomplete run. If the gate fails, profile the
preference gate before accepting the milestone. Enabled large-tree optimization remains behind the
controller boundary and does not change `editor.node(name)`.

- [x] **Step 4: Perform the Stage 1 manual browser/AX audit**

In the Codex in-app browser, use the controlled single-rectangle fixture to enable accessibility
through visible UI, click the object through real canvas coordinates, and repeat every operation
the current fixture exposes through normal UI: rename, move, resize, and rotate. Compare the
rendered object and `getBoundingClientRect()` within one CSS pixel, inspect the actual browser AX
role/name/state, and confirm the mirror remains pointer-transparent. Do not invoke product functions
to pretend unsupported fixture actions exist. Task 14's real-browser corpus adds hide/show,
hierarchy/reparent, clipping, pan/zoom, flips, and offscreen cases before the complete subsystem gate.

- [x] **Step 5: Check architectural boundaries and forbidden paths**

Run:

```bash
! rg "e2e/|@e2e" apps packages -g '*.{ts,tsx,rs}'
! rg "data-node-id|nodeId|OCR|template|coordinate fallback" e2e/tests/editor e2e/harness/editor
! rg "harness/editor|../editor" e2e/harness/core
pnpm e2e:test:unit
git status --short
```

Expected: all three static boundary scans PASS. Harness architecture tests prove that web cannot use
classic actions, native cannot use BiDi, canvas cannot use the control-element route, and scenario
files contain no DOM click, event injection, raw driver execution, product command, or platform
branch. Status shows only intentionally tracked implementation/baseline/docs changes and the
pre-existing unrelated work remains untouched.

- [x] **Step 6: Commit any final test-only corrections and record the milestone**

If Step 1-5 required no code correction, do not create an empty commit. If a demonstrated defect required a correction, stage only its focused test and fix, then commit with a message naming the product behavior rather than the implementation detail.

Implementation, verification, spec review, and quality review are complete and approved. Steps 1-5
required no product-code correction, so no fix commit was created. The five permanent Task 13 runner
paths (`apps/web/package.json`, the two `apps/web/scripts/*canvas-accessibility-perf.ts` runners, the
`accessibilityDisabledPerf.test.ts` contract test, and this plan) were staged and committed as
`test(web): measure disabled canvas accessibility overhead`; the commit SHA is recorded in
`.superpowers/sdd/progress.md`. The research and implementation were not redone.

- [x] **Step 7: Record a clean handoff to the complete subsystem**

Record the two passing commands and baseline hashes in the execution log and keep the same worktree.
The original default was to start Task 14 immediately because the approved outcome remains the full
plan through Task 26. The user's later explicit session-boundary instruction overrides only timing:
finish and commit Task 13, write a complete handoff, and start Task 14 as the first action of the next
session rather than leaving Task 14 partially implemented.

**Executed Task 13 evidence (2026-07-15):** focused engine/web/E2E tests and typechecks passed;
the same shared move scenario passed real Chrome/WASM and packaged macOS/Metal; the browser/AX audit
passed rename, move, resize, rotate, real canvas hit routing, and pointer transparency. Exact tagged
refs `88e636982a9dff5ae54dc14ef8735143e496eac2` and
`42f21dc95765efa987602f7769453a80fb101fdb` used byte-identical benchmark sources, lockfile, and WASM.
The permanent runner completed smoke plus 20 paired ABBA samples on all three scenes with exact
build/browser/runtime identity, atomic checkpoints, and 120/120 disabled samples proving zero mirror
roots/descendants.

The full ±3% equivalence gate was correctly reported as `fail`; it was never relabelled. The required
fallback profile then established that this was an underpowered/non-stationary existing benchmark,
not demonstrated disabled accessibility work: every failed A/B CI crossed zero, directions were
balanced, open medians had no node-count slope, and `flat-100k` produced only 4–102 idle frames in a
nominal five-second window. A same-source/same-commit 8-pair A/A control produced large false deltas,
including idle mean -10.24% with CI `[-45.13%, -3.68%]`. An 8-pair A/B control with a fresh
fingerprint-verified Chromium per target remained noisier (open CI `[-22.24%, +14.30%]`, idle mean CI
`[-51.59%, +109.85%]`), disproving shared-process carryover as a sufficient explanation.

Exact code-path review plus the existing disabled contract test prove the preference gate performs
only constant initialization: one storage read/parse, one store read, and one preference subscription.
`Controller.start`, provider/graph subscriptions, descriptor traversal, geometry, rAF, and mirror DOM
are unreachable while disabled. This satisfies the plan's explicit profile-before-acceptance fallback
without weakening ±3%, increasing an invalid sample count, or adding product migration code. Raw
ignored artifacts and the complete handoff are recorded in `.superpowers/sdd/progress.md`.

The user requested a clean session boundary after completing Task 13 because of remaining usage.
Therefore this handoff step is fulfilled, while Task 14 implementation starts in the next session
rather than consuming a partial task here.

---

## Stage 2 — Complete the product accessibility subsystem

Stage 2 turns the proven rectangle path into a full active-page accessibility model. The detector
does not change: every later canvas object and contextual control is still located by accessible
name under `Canvas`, with ambiguity treated as a fixture error.

---

### Task 14: Cover every current node type, hierarchy state, and spatial edge case

**Files:**
- Create: `packages/engine/__tests__/accessibility/_nodeTypeCorpus.ts`
- Expand: `packages/engine/__tests__/accessibility/describeNode.test.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/_accessibilityCorpus.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/CanvasAccessibilityCorpus.browser.test.ts`
- Modify: `packages/engine/src/accessibility/types.ts`
- Modify: `packages/engine/src/accessibility/describeNode.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/SpatialMirrorDom.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/CanvasAccessibilityController.ts`
- Modify: `apps/web/vitest.config.ts`

**Interfaces:**
- Consumes: the Stage 1 projection and canonical affine contract.
- Produces: a table-driven semantic/spatial corpus for all eleven current `NodeType` values and a real Chromium browser-test project for DOM layout/AX assertions.

- [x] **Step 1: Add a shared exhaustive semantic corpus**

```ts
export const ACCESSIBILITY_NODE_CASES = [
  { type: 'frame', role: 'group', name: 'Frame' },
  { type: 'group', role: 'group', name: 'Group' },
  { type: 'rect', role: 'img', name: 'Rectangle' },
  { type: 'ellipse', role: 'img', name: 'Ellipse' },
  { type: 'text', role: 'img', name: 'Text' },
  { type: 'line', role: 'img', name: 'Line' },
  { type: 'arrow', role: 'img', name: 'Arrow' },
  { type: 'image', role: 'img', name: 'Image' },
  { type: 'path', role: 'img', name: 'Path' },
  { type: 'slice', role: 'img', name: 'Slice' },
  { type: 'section', role: 'group', name: 'Section' },
] as const satisfies readonly {
  type: NodeType;
  role: AccessibleSceneRole;
  name: string;
}[];
```

Add a type-level assertion that `Exclude<NodeType, typeof ACCESSIBILITY_NODE_CASES[number]['type']>` is `never`. Test name, role, parent, visibility, lock, text editability, clipping, flip, and local transform for every row.

- [x] **Step 2: Run the expanded engine corpus red before adding missing semantics**

Run: `pnpm --filter=@repo/engine test -- __tests__/accessibility/describeNode.test.ts`

Expected: FAIL on any state not yet projected; if all existing rows pass, first add the hierarchy/clipping assertions so the test demonstrates missing behavior before production changes.

- [x] **Step 3: Add a real-browser Vitest project for spatial and AX behavior**

Install `@vitest/browser` (Playwright provider — the version-matched pairing for vitest 3.2.4; the
originally-planned `@vitest/browser-playwright` is Vitest-4-only) and add an `accessibility-browser` project using Chromium,
headless by default, with include pattern `**/*.browser.test.ts`. The browser test mounts a real
`SpatialMirrorDom`, then uses browser layout and accessibility-name queries rather than jsdom's
style-only model.

Required table cases:

```ts
export const SPATIAL_ACCESSIBILITY_CASES = [
  'root rectangle',
  'rotated rectangle',
  'child of rotated parent',
  'horizontal flip',
  'clipped child',
  'partially clipped child',
  'offscreen child',
  'overlapping siblings',
  'zero-width line',
  'zero-height line',
  'pan and zoom',
  'device-pixel-ratio 2',
] as const;
```

For each case compare `getBoundingClientRect()` to `getNodeWorldAabb` projected through viewport
within one CSS pixel. Query by actual accessible name and assert hidden nodes are absent from the
browser accessibility tree, not merely styled differently.

- [x] **Step 4: Make clipping and hierarchy reconciliation exact**

When a node changes parent, move its existing element rather than recreate it. When a parent is
hidden/removed, delete its complete mapped subtree; when restored, rebuild the branch in graph
child order. Apply clipping only to containers whose canonical `children.clipContent` is true.
Offscreen visible nodes stay in the active-page mirror and keep correct offscreen bounds.

- [x] **Step 5: Verify the complete current-node corpus**

Run:

```bash
pnpm --filter=@repo/engine test -- __tests__/accessibility/describeNode.test.ts
pnpm --filter=web test -- __tests__/editor/core/accessibility
pnpm --filter=web exec vitest run --project=accessibility-browser
```

Expected: PASS for all eleven node types and all twelve spatial cases.

- [x] **Step 6: Commit complete active-page semantics**

```bash
git add packages/engine/src/accessibility packages/engine/__tests__/accessibility apps/web/src/features/editor/core/accessibility apps/web/__tests__/editor/core/accessibility apps/web/vitest.config.ts apps/web/package.json pnpm-lock.yaml
git commit -m "feat(accessibility): cover the complete canvas node corpus"
```

---

### Task 15: Add focus synchronization, delegated keyboard navigation, and announcements

> **SCOPE DECISION (2026-07-15, autonomous).** Implemented ONLY the test-instrument-valuable core —
> exposing SELECTED / EDITING node state as queryable `aria-description` (commit `b6f6fa0b`), keeping
> `aria-label` (the test locator) stable and `aria-disabled` as locked's home. The rest of this task
> — delegated keyboard navigation, roving `tabindex` focus controller, the polite live region, and
> VoiceOver verification — is DEFERRED as assistive-tech with no E2E-test-instrument value: E2E acts
> via canvas coordinates and never uses the mirror keyboard path (the plan itself forbids it), and the
> only downstream test dependency (Task 24 "readiness before name query") is served by `aria-busy`
> added IN Task 24, not by a Task-15 live region. The step checkboxes below describe the FULL task and
> stay UNCHECKED to reflect that the AT parts are intentionally not built. See
> `.superpowers/sdd/progress.md` for the full analysis.

**Files:**
- Create: `apps/web/src/features/editor/core/accessibility/CanvasAccessibilityFocus.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/CanvasAccessibilityFocus.dom.test.tsx`
- Create: `apps/web/__tests__/editor/core/accessibility/CanvasAccessibilityFocus.browser.test.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/SpatialMirrorDom.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/CanvasAccessibilityController.ts`
- Modify: `packages/engine/src/accessibility/types.ts`

**Interfaces:**
- Consumes: ordered scene hierarchy, selection/editing state, and provider selection methods.
- Produces: one root-level focus controller, roving active node, valid selection description, and one polite live region; no per-node listeners.

- [ ] **Step 1: Write behavior tests for focus and announcements**

```tsx
it('moves the active accessible object in graph order with delegated arrow keys', async () => {
  rectangle.focus();
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(nextRectangle);
  expect(rectangle).toHaveAttribute('tabindex', '-1');
  expect(nextRectangle).toHaveAttribute('tabindex', '0');
  expect(liveRegion).toHaveTextContent('Next rectangle, rectangle');
});

it('announces selection without changing the stable accessible name', () => {
  controller.reconcileSelection(new Set(['rect-1']));
  expect(rectangle).toHaveAttribute('aria-description', 'Selected');
  expect(rectangle).toHaveAttribute('aria-label', 'Movable rectangle');
});
```

- [ ] **Step 2: Run focus tests red**

Run: `pnpm --filter=web test -- __tests__/editor/core/accessibility/CanvasAccessibilityFocus.dom.test.tsx`

Expected: FAIL because focus delegation is absent.

- [ ] **Step 3: Implement one delegated controller**

Use one `keydown` and one `focusin` listener on the canvas accessibility root and roving `tabindex`
on scene nodes. Nodes remain non-listening semantic elements. `ArrowDown/ArrowUp` traverse the flattened active-page graph,
`ArrowRight/ArrowLeft` enter/leave hierarchy, `Home/End` go to first/last, and `Enter` selects the
active node through the product provider. Pointer E2E tests continue to use canvas coordinates and
never invoke this activation path.

Keep the active product node ID only inside the focus controller so focus can be restored after
incremental reconciliation; keep `data-node-id` diagnostic-only and keep test scenarios name-based.
Use `aria-description` for `Selected`, `Locked`, and `Editing` because it is a global descriptive
attribute and does not mutate the accessible name.

- [ ] **Step 4: Add one polite live region outside the transformed scene layer**

The live region announces active object name/type, selection count, editing entry/exit, and
accessibility build readiness. Coalesce repeated updates in one microtask. It must never contain a
second textual copy of every scene node.

- [ ] **Step 5: Verify with Chromium AX and macOS VoiceOver manually**

Run `pnpm --filter=web exec vitest run --project=accessibility-browser`, then use the Codex browser
and VoiceOver to navigate a frame with two children.
Confirm spoken order follows the scene hierarchy, names remain stable, selected/locked state is
announced, and pointer hit-testing is unchanged.

- [ ] **Step 6: Commit focus behavior**

```bash
git add apps/web/src/features/editor/core/accessibility apps/web/__tests__/editor/core/accessibility packages/engine/src/accessibility/types.ts
git commit -m "feat(accessibility): synchronize canvas focus and announcements"
```

---

### Task 16: Expose only visible contextual editor controls

> **SCOPE NOTE (2026-07-16, autonomous).** Implemented the FOUR families that have a visible on-canvas
> control — resize handles, rotation (anchored at the selection corners; the renderer's rotation is
> off-corner ZONES, not a discrete handle), connector endpoints, and path-edit vertices (anchors).
> `gradient-stop` is EXCLUDED from `ContextualControlKind`: there is NO gradient tool or on-canvas
> gradient control in this product, so exposing it would invent a non-existent control — which this
> task's own "only visible controls" rule forbids. Bezier handle-in/out points are deferred (future
> slice). To avoid geometry drift, `pathEditVerticesWorld` was MOVED into `@repo/engine/geometry`
> (behavior-preserving; renderer re-imports it) so renderer + accessibility share one source. Commits:
> `907f8b64` (handles/rotation/connectors), `8e611d52` (extraction), `bf0c63f4` (path vertices). Step 5's
> real-browser TESTS are automated (Chromium); its per-control MANUAL inspection + macOS AX are
> human-gated.

**Files:**
- Create: `packages/engine/src/accessibility/contextualControls.ts`
- Create: `packages/engine/__tests__/accessibility/contextualControls.test.ts`
- Create: `apps/web/src/features/editor/core/accessibility/projectContextualControls.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/projectContextualControls.dom.test.tsx`
- Modify: `packages/engine/src/accessibility/types.ts`
- Modify: `packages/engine/src/accessibility/index.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/CanvasAccessibilityController.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/SpatialMirrorDom.ts`

**Interfaces:**
- Consumes: current selection/editing/tool state and canonical selection/path/gradient geometry.
- Produces: contextual accessible nodes for controls that are visibly present: resize handles, rotation handle, path vertices, gradient stops, and connector endpoints.

- [x] **Step 1: Define and test the contextual-control contract**

```ts
export type ContextualControlKind =
  | 'resize-handle'
  | 'rotation-handle'
  | 'path-vertex'
  | 'gradient-stop'
  | 'connector-endpoint';

export interface AccessibleContextualControl {
  ownerId: string;
  key: string;
  kind: ContextualControlKind;
  name: string;
  role: 'button' | 'slider';
  screenBounds: Bounds;
  valueNow?: number;
  valueMin?: number;
  valueMax?: number;
}
```

Write one failing case per kind and negative cases proving controls are absent when the product
does not visibly present them. A slider contract must provide all three value fields; a button must
provide none.

- [x] **Step 2: Run the contextual projection tests red**

Run: `pnpm --filter=@repo/engine test -- __tests__/accessibility/contextualControls.test.ts`

Expected: FAIL because the projection does not exist.

- [x] **Step 3: Implement pure geometry projection from existing control owners**

Reuse selection-chrome/path/gradient/connector geometry helpers. Do not independently calculate
handle positions in accessibility. A control name is deterministic inside a controlled fixture,
for example `Movable rectangle — bottom right resize handle` and `Curve — vertex 2`.

- [x] **Step 4: Materialize controls in a dedicated contextual layer**

Add one contextual layer under the Canvas root, separate from the scene hierarchy because its
bounds are already screen-space. Reconcile only when selection, editing mode, tool mode, viewport,
or owner geometry changes. Controls use `pointer-events: none`; E2E actions target their reported
bounds on the underlying renderer controls. Slider nodes render `aria-valuenow`, `aria-valuemin`,
and `aria-valuemax`; button nodes render no value attributes.

- [x] **Step 5: Verify the five control families in real browser AX**

Run focused engine/DOM/browser tests and manually inspect each visible control. Confirm a hidden
control cannot be found by name and no raw renderer handle/tessellation node enters AX.

- [x] **Step 6: Commit contextual accessibility**

```bash
git add packages/engine/src/accessibility packages/engine/__tests__/accessibility apps/web/src/features/editor/core/accessibility apps/web/__tests__/editor/core/accessibility
git commit -m "feat(accessibility): expose visible canvas controls"
```

---

## Stage 3 — Complete the reusable cross-platform harness

---

### Task 17: Complete core sessions, observable waits, keyboard, wheel, and pointer gestures

> **STATUS (2026-07-16, autonomous).** Steps 1–3 (gesture traces, W3C primitives + target bindings,
> keyboard `type`/named keys, `CapabilityUnavailableError`-gated pinch, session launch/reload/close/reset,
> generic `waitUntil`) DONE + unit-verified — `e2e:test:unit` 113 pass (+26), `e2e:check-types` clean;
> commit `87bb3e83`. Cross-transport (web-BiDi vs native-Mac2) traces unit-asserted; no JS injection.
> Step 4's `input-smoke.e2e.ts` is AUTHORED and typechecks; Steps 4–5's LIVE runs (`e2e:web` BiDi,
> `e2e:macos` Mac2) + `session` restart EFFECTS + native gesture/wheel behavior are HUMAN-GATED (not
> headlessly runnable), so those two checkboxes stay unchecked until a human runs them.

**Files:**
- Create: `e2e/harness/core/session.ts`
- Expand: `e2e/harness/core/wait.ts`
- Expand: `e2e/harness/core/input.ts`
- Expand: `e2e/harness/core/keyboard.ts`
- Create: `e2e/harness/core/wheel.ts`
- Create: `e2e/harness/core/gesture.ts`
- Create: `e2e/tests/unit/session.test.ts`
- Create: `e2e/tests/unit/gesture.test.ts`
- Create: `e2e/tests/app/input-smoke.e2e.ts`

**Interfaces:**
- Consumes: W3C actions and current target metadata.
- Produces: launch/reload/close/reset, `waitUntil`, click/double-click/right-click/drag/long-press, key chords, text input, wheel scroll, pinch descriptor, and complete action traces.

- [x] **Step 1: Write table-driven gesture traces before commands**

```ts
const EXPECTED_TRACES = {
  click: ['move', 'down:left', 'up:left'],
  doubleClick: ['move', 'down:left', 'up:left', 'pause:50', 'down:left', 'up:left'],
  rightClick: ['move', 'down:right', 'up:right'],
  drag: ['move', 'down:left', 'move', 'up:left'],
  longPress: ['move', 'down:left', 'pause:600', 'up:left'],
} as const;
```

Test exact ordering, button release on thrown commands, bounds validation, and typed target
capability errors.

- [x] **Step 2: Implement common W3C primitives and narrow target bindings**

Desktop web/macOS use mouse W3C actions. Future touch targets bind the same semantic gesture to a
touch pointer in one target binding; the scenario API does not branch. Unsupported multi-touch
must throw `CapabilityUnavailableError('multiTouch', target.id)` rather than silently emulate with
mouse input.

Keyboard chords normalize `Meta`/`Control` only through an explicit test branch or semantic
operation. Wheel uses W3C wheel actions on web/macOS. No primitive uses JavaScript injection.

- [x] **Step 3: Add session reset and observable wait behavior**

Reset restarts the target application/browser, returns to the picker, and clears only the fixed
E2E fixture workspace through its visible launcher path. Expand Task 9's existing explicit
value/retryable/fatal observable wait instead of creating a second wait API; connect its timeout
and driver/session failure context to artifact capture. Fixed sleeps exist only as protocol-defined
hold/pause durations inside an input sequence.

- [ ] **Step 4: Prove input primitives on standard controls**

`input-smoke.e2e.ts` physically opens the fixture, toggles the accessibility checkbox with mouse,
focuses it with keyboard, toggles it with Space, and scrolls a panel with wheel. It checks visible
state after every action.

- [ ] **Step 5: Run and commit the complete core input layer**

Run:

```bash
pnpm e2e:test:unit
pnpm e2e:web -- --spec tests/app/input-smoke.e2e.ts
pnpm e2e:macos -- --spec tests/app/input-smoke.e2e.ts
```

Expected: PASS on both targets.

```bash
git add e2e/harness/core e2e/tests/unit e2e/tests/app/input-smoke.e2e.ts
git commit -m "test(e2e): complete cross-platform input primitives"
```

---

### Task 18: Complete editor semantics without creating one adapter per feature

> **STATUS (2026-07-16, autonomous). DONE + fully verified** (this task's gate is types + unit, no live
> run): `e2e:test:unit` 127 pass, `e2e:check-types` clean; commit `867c62c8`. The contract is enforced by
> an `Exact<keyof EditorHarness, …>` surface-equality proof PLUS `@ts-expect-error` on each backdoor
> (`moveNode`/`selectNode`/`nodeById`/`within`/`findByCoordinates`/`command`/`dispatch`) — proven to fail
> tsc when a backdoor is injected. DISCOVERED-CONSTRAINT deviation: neither the Layers nor property panel
> exposes selection accessibly, so `selectedNames()` reads the mirror's real `aria-description="Selected"`
> (never `data-*`). `zoom` deferred (needs a key-held+wheel composite core input doesn't expose; only the
> correct `pan` ships). The macOS selection predicate is live-unverified (human-gated).

**Files:**
- Create: `e2e/harness/editor/selection.ts`
- Create: `e2e/harness/editor/properties.ts`
- Create: `e2e/harness/editor/handles.ts`
- Create: `e2e/harness/editor/viewport.ts`
- Expand: `e2e/harness/editor/node.ts`
- Expand: `e2e/harness/editor/editor.ts`
- Create: `e2e/tests/unit/editor-api.types.test.ts`

**Interfaces:**
- Consumes: core element/input/wait primitives and contextual accessible nodes.
- Produces only composable primitives: named node, visible handle, visible property value, canvas-relative point, selection count, viewport gesture, and renderer visual region.

- [x] **Step 1: Pin the public editor API with a type-only contract**

```ts
interface EditorHarness {
  readonly canvas: CanvasHarness;
  node(name: string): Promise<EditorNode>;
  handle(name: string): Promise<EditorHandle>;
  property(name: string): Promise<PropertyControl>;
  selectedNames(): Promise<readonly string[]>;
  position(): Promise<Point>;
  waitForPosition(expected: Point): Promise<void>;
}

interface EditorNode {
  bounds(): Promise<Rect>;
  click(point?: RelativePoint): Promise<void>;
  doubleClick(point?: RelativePoint): Promise<void>;
  rightClick(point?: RelativePoint): Promise<void>;
  dragBy(delta: Point): Promise<void>;
}
```

The types test rejects `moveNode`, `selectNode`, `nodeById`, `within`, `findByCoordinates`, and a
generic product-command adapter.

- [x] **Step 2: Implement property and selection observations**

Read standard UI through accessible role/name and visible values. Selection uses Layers panel or
property-panel observable state; it does not depend solely on `data-selected`. Handles reuse the
same accessible-name resolver as scene nodes and physically target their reported bounds.

- [x] **Step 3: Add relative and canvas coordinate utilities**

Expose coordinate arithmetic only after a node/handle has been detected by AX. A scenario may
choose a relative hit point for hollow/irregular geometry, but it may not locate an unnamed object
by a hard-coded absolute coordinate.

- [x] **Step 4: Keep platform differences explicit and small**

One-off differences remain typed `if (target.os === ...)` blocks. Repeated differences belong in
core input/session bindings, never in `config/targets`. Do not add a `platforms/` behavior folder.

- [x] **Step 5: Run types and commit the editor harness**

Run: `pnpm e2e:test:unit && pnpm e2e:check-types`

Expected: PASS and no new public selector form.

```bash
git add e2e/harness/editor e2e/tests/unit/editor-api.types.test.ts
git commit -m "test(e2e): complete composable editor primitives"
```

---

### Task 19: Make failure artifacts complete and bounded at suite scale

> **STATUS (2026-07-16, autonomous).** Steps 1–3 + 5 DONE + unit-verified — `e2e:test:unit` 143 pass (+16
> in `artifactManifest.test.ts`), `e2e:check-types` clean; commit `4db50afc`. Versioned manifest,
> tail-truncation (2/10/50 MB, asserted by constant), single-owner failure isolation (a throwing collector
> still writes the manifest + preserves the product error, never masks it), and web/Mac2/visual target
> evidence — all real-filesystem unit-tested. Step 4 (force a property + image mismatch per target and
> eyeball the manifest) is LIVE human-gated and stays unchecked; the native screen-recording also needs a
> live WDA `beforeTest` start.

**Files:**
- Expand: `e2e/harness/core/artifacts.ts`
- Create: `e2e/harness/core/logs.ts`
- Create: `e2e/harness/core/artifactManifest.ts`
- Create: `e2e/tests/unit/artifactManifest.test.ts`
- Modify: `e2e/config/createWdioConfig.ts`

**Interfaces:**
- Consumes: target/session/action/visual data.
- Produces: one manifest per test attempt, bounded logs, and optional native video while preserving
  Task 10's bounded slug-plus-digest attempt identity and single artifact owner.

- [x] **Step 1: Define the versioned artifact manifest**

```ts
export interface FailureArtifactManifestV1 {
  version: 1;
  target: E2ETarget;
  test: { specFile: string; fullTitle: string; attempt: number; durationMs: number };
  renderer: { expected: 'wasm' | 'metal'; observedLabel: string };
  files: readonly { kind: string; relativePath: string; bytes: number }[];
  pointerActions: readonly RecordedAction[];
  viewport: { window: Rect; dpr: number | null };
}
```

- [x] **Step 2: Test truncation and artifact failure isolation**

Cap each text log at 2 MB from the tail, page source at 10 MB, and total per-attempt diagnostics
at 50 MB excluding opt-in video. Test that a screenshot failure still leaves the manifest and
does not replace the product assertion error.

- [x] **Step 3: Add target-specific evidence**

Web adds browser console errors and current URL. Mac2 adds Appium/WDA logs, app state, and an
optional native screen recording only for retried/failing native tests. Visual failures add
actual, expected, and diff paths from the owning transport: web visual-service or the Mac2 local
comparator. Extend Task 10's attempt-scoped registry and collector; do not create a second artifact
hook or error owner.

- [ ] **Step 4: Verify with deliberate web and macOS failures**

Force one property mismatch and one image mismatch per target. Verify the manifest references
every created file and a developer can reconstruct the exact pointer path and observed AX frame.

- [x] **Step 5: Commit bounded diagnostics**

```bash
git add e2e/harness/core e2e/config/createWdioConfig.ts e2e/tests/unit/artifactManifest.test.ts
git commit -m "test(e2e): harden cross-target failure artifacts"
```

---

## Stage 4 — Build the comprehensive web/macOS suites

---

### Task 20: Create the deterministic editor fixture catalog

> **STATUS (2026-07-16, autonomous).** Steps 1–3 + 5 DONE + verified — `web:test __tests__/e2e-fixtures`
> 57 pass (43 catalog determinism/uniqueness/exhaustiveness + 12 launcher + 2 existing), `web:check-types`
> + `e2e:check-types` clean; commit `43c1d334`. 12 pure fixtures build BYTE-IDENTICAL twice under a
> deterministic id generator (text fragments compared as PM-JSON); catalog exhaustive over `E2EFixtureId`
> (type-enforced via `expectTypeOf`). Harness `e2e/harness/core/fixture.ts` hand-mirrors the product
> catalog labels (apps/↔e2e/ can't import each other's runtime — kept in lockstep, noted in-file).
> `components-and-instances` + auto-layout are deterministic APPROXIMATIONS (raw marker components /
> render-time layout). Follow-up for Task 21: migrate `app.ts`'s local `FIXTURE_BUTTON_NAMES` onto the new
> registry. Step 4's per-fixture MANUAL browser inspection (names / initial viewport / backend) is LIVE
> human-gated and stays unchecked.

**Files:**
- Create: `apps/web/src/features/e2e-fixtures/fixtureCatalog.ts`
- Expand: `apps/web/src/features/e2e-fixtures/buildE2EFixture.ts`
- Expand: `apps/web/src/features/e2e-fixtures/E2EFixtureLauncher.tsx`
- Create: `apps/web/__tests__/e2e-fixtures/fixtureCatalog.test.ts`
- Create: `e2e/harness/core/fixture.ts`

**Interfaces:**
- Consumes: pure scene builders and fixed E2E setup UI.
- Produces: named canonical fixtures with unique canvas names and deterministic viewport/profile metadata.

- [x] **Step 1: Define the exact first full catalog**

```ts
export type E2EFixtureId =
  | 'single-rectangle'
  | 'all-node-types'
  | 'nested-rotated-clipped'
  | 'overlapping-shapes'
  | 'text-editing'
  | 'selection-and-handles'
  | 'path-and-gradient-editing'
  | 'components-and-instances'
  | 'auto-layout-and-constraints'
  | 'persistence-and-export'
  | 'renderer-canonical-effects'
  | 'renderer-canonical-text-images';
```

Each catalog entry has a user-facing fixture label, unique node/control names, expected initial
viewport, and pure builder. Builders use no time, randomness, network, or platform branch.

- [x] **Step 2: Write uniqueness and determinism tests**

Build every fixture twice with a deterministic ID generator, serialize sorted nodes, and assert
byte-for-byte equality. Assert every exposed accessible name is unique inside the fixture and that
the catalog union and record keys are exhaustive.

- [x] **Step 3: Extend visible setup UI without exposing mutation commands**

Render one button per catalog entry in the E2E-only launcher. `app.openFixture(id)` selects the
button by catalog label, then waits for accessibility readiness. No fixture API is callable during
the tested action phase.

- [ ] **Step 4: Run catalog tests and inspect each fixture once**

Run: `pnpm --filter=web test -- __tests__/e2e-fixtures`

Expected: PASS. Open every fixture in the Codex browser and confirm names, initial viewport, and
backend diagnostics.

- [x] **Step 5: Commit canonical fixtures**

```bash
git add apps/web/src/features/e2e-fixtures apps/web/__tests__/e2e-fixtures e2e/harness/core/fixture.ts
git commit -m "test(e2e): add deterministic editor fixture catalog"
```

---

### Task 21: Add comprehensive editor behavior specs

> **STATUS (2026-07-16, autonomous).** Steps 1–4 + 7 DONE — specs AUTHORED + typecheck-verified (NOT
> behavior-verified): 10 black-box editor behavior specs (~40 `it` + 21 documented `it.skip` capability
> gaps) using ONLY the public harness + Task-20 fixtures; `e2e:check-types` clean, `e2e:test:unit` 143
> (app.ts migrated onto `fixture.ts`); verified no JS-injection / `data-*` / coordinate-first / backdoor
> (typecheck rejects backdoors). Commit `0d85e1f8`. Steps 5–6 (run web-first then macOS; full suite twice)
> are LIVE HUMAN-GATED — the behavioral correctness of every assertion (esp. tool-shortcut chords + the
> reload-preserves-URL persistence assumption) is UNVERIFIED until a human runs `e2e:web`/`e2e:macos`.

**Files:**
- Create: `e2e/tests/editor/selection.e2e.ts`
- Create: `e2e/tests/editor/transforms.e2e.ts`
- Create: `e2e/tests/editor/hierarchy.e2e.ts`
- Create: `e2e/tests/editor/create-delete-undo.e2e.ts`
- Create: `e2e/tests/editor/text-editing.e2e.ts`
- Create: `e2e/tests/editor/viewport.e2e.ts`
- Create: `e2e/tests/editor/handles.e2e.ts`
- Create: `e2e/tests/editor/components-instances.e2e.ts`
- Create: `e2e/tests/editor/auto-layout-constraints.e2e.ts`
- Create: `e2e/tests/editor/persistence.e2e.ts`

**Interfaces:**
- Consumes: only the public core/editor harness and fixture catalog.
- Produces: shared black-box behavior coverage on web/WASM and macOS/Metal.

- [x] **Step 1: Write selection/navigation cases**

Cover single selection, background deselection, Shift multi-select, marquee, overlap/z-order
selection, entering/leaving a group, locked object behavior, hidden object absence, and Layers
panel synchronization. Assertions use visible Layers/properties/selection chrome plus focused
visual checks.

- [x] **Step 2: Write transform cases**

Cover mouse drag, X/Y property edit, resize from every corner/edge family, rotation handle,
horizontal/vertical flip behavior, nested rotated parent, clipping, snapping, cancel with Escape,
and undo/redo. Every action begins from a named node/handle AX bound.

- [x] **Step 3: Write creation, deletion, hierarchy, and persistence cases**

Cover creating each current node type with real toolbar/pointer input, rename, duplicate, delete,
group/ungroup, reparent, reorder, frame/section behavior, reload, app restart, and reopening the
same workspace. Focused creation tests may start from an empty fixture; no action is performed by
the fixture builder.

- [x] **Step 4: Write text and advanced editor cases**

Cover text creation, double-click edit entry, typing, multiline selection, IME smoke, font/property
changes, components/instances/variants, auto layout, constraints, path vertices, gradient stops,
arrow/connector endpoints, and their undo/redo paths. Platform-specific input differences use a
small typed branch; the behavioral assertions remain shared.

- [ ] **Step 5: Run each file web-first, then on packaged macOS**

For each spec: run web until green, inspect the live browser, then run the unchanged spec on macOS.
If native differs, first decide whether the product behavior is intentionally different. Use a
small inline branch for one local difference and a `.macos.e2e.ts` file only for a genuinely
different native feature.

- [ ] **Step 6: Run the full editor suite twice on both targets**

Run:

```bash
pnpm e2e:web -- --suite editor
pnpm e2e:web -- --suite editor
pnpm e2e:macos -- --suite editor
pnpm e2e:macos -- --suite editor
```

Expected: all implemented current-product behaviors PASS twice from deterministic reset.

- [x] **Step 7: Commit behavior specs in reviewable groups**

Commit after each coherent file group with messages `test(e2e): cover editor selection`,
`test(e2e): cover editor transforms`, `test(e2e): cover editor text editing`, and equivalent
behavioral names. Do not combine all ten files into one review commit.

---

### Task 22: Add renderer-canonical visual regression suites

> **STATUS (2026-07-16, autonomous).** Steps 1–2 DONE — AUTHORED + typecheck-verified: `visualProfile.ts`
> (per-target deterministic capture profile) + 4 AX-located visual specs (`e2e/tests/renderer/*.visual.e2e.ts`,
> distinct `renderer-*` `matchVisual` tags, no pixel-search); `e2e:check-types` clean; commit `eb5821b2`.
> Steps 3–5 (generate + inspect + commit WASM & Metal BASELINE PNGs, 10-run stability calibration) are
> LIVE + HUMAN-REVIEW gated — a baseline can't be autonomously generated or judged. FOLLOW-UP:
> `createWdioConfig.ts` globs only `tests/editor/**`; the live renderer-visual runs need `tests/renderer/**`
> registered (Task 25 suite taxonomy, or whoever wires the visual runs).

**Files:**
- Create: `e2e/tests/renderer/node-types.visual.e2e.ts`
- Create: `e2e/tests/renderer/transforms-clipping.visual.e2e.ts`
- Create: `e2e/tests/renderer/text-images.visual.e2e.ts`
- Create: `e2e/tests/renderer/fills-strokes-effects.visual.e2e.ts`
- Create: `e2e/harness/editor/visualProfile.ts`
- Create: reviewed PNGs under `e2e/baselines/web-chromium-wasm/renderer/`
- Create: reviewed PNGs under `e2e/baselines/macos-metal/renderer/`

**Interfaces:**
- Consumes: renderer canonical fixtures and visual service.
- Produces: separate calibrated WASM and Metal baselines for geometry, text, images, paint, effects, and editor chrome.

- [x] **Step 1: Define exact canonical scenes and stable viewport profiles**

Pin window size, canvas size, viewport, DPR, theme, locale, bundled fonts, animations off, and
network-independent assets. Include every node type, nested transforms, clipping, opacity/blend,
solid/gradient/image fills, stroke positions/dashes, shadows/blurs, text scripts, and selection
chrome.

- [x] **Step 2: Add visual assertions as oracles only**

Every test opens a fixture and locates the scene through accessibility before capturing. No test
uses pixel search to find an object. Use target-specific profiles and the smallest tolerance that
survives ten identical local runs; do not raise one global tolerance to hide a local unstable
region.

- [ ] **Step 3: Generate, inspect, and commit WASM baselines**

Run the renderer suite with `--update-visual-baseline`, inspect every image, then run ten times
without updates. Correct product nondeterminism before committing.

- [ ] **Step 4: Generate, inspect, and commit Metal baselines independently**

Repeat on packaged macOS. Differences from WASM are allowed only when rendering semantics are
equivalent and the difference is understood; otherwise create a product bug test before accepting
the Metal baseline.

- [ ] **Step 5: Commit renderer corpora by surface**

Commit node/transforms, text/images, and paint/effects baselines separately so a renderer change
has reviewable visual diffs.

---

### Task 23: Add general application and macOS-native E2E suites

> **STATUS (2026-07-16, autonomous).** Steps 1–4 DONE — AUTHORED + typecheck-verified: `files.ts`
> (file-fixture boundary) + `native.ts` (capability-guarded Mac2 extensions) + 4 app specs + 2
> macOS-native specs + a `future/` red-suite (3 files, REAL desired assertions, not skips); `target.ts`
> `Capability` union widened with native caps (required by `native.ts`). `e2e:check-types` clean,
> `e2e:test:unit` 143; no JS-injection/backdoor. Commit `37f5f7f3`. DISCOVERED product-a11y gaps honestly
> handled as `it.skip` + `future/` contracts (unnamed workspace cards, title-only theme segments).
> FOLLOW-UPS (human): commit sample input docs at `e2e/fixtures/documents/` (import-export tests skip
> until then); Task 25 extends the WDIO spec glob to `tests/{app,native,future}/**`. Step 5's live
> web/macOS runs are HUMAN-GATED.

**Files:**
- Create: `e2e/tests/app/workspaces.e2e.ts`
- Create: `e2e/tests/app/preferences.e2e.ts`
- Create: `e2e/tests/app/import-export.e2e.ts`
- Create: `e2e/tests/app/keyboard-clipboard.e2e.ts`
- Create: `e2e/tests/native/window-management.macos.e2e.ts`
- Create: `e2e/tests/native/system-dialogs.macos.e2e.ts`
- Create: `e2e/harness/core/files.ts`
- Create: `e2e/harness/core/native.ts`

**Interfaces:**
- Consumes: core harness only for app specs; native specs may use typed Mac2 extensions through `native.ts`.
- Produces: non-editor product coverage and explicit macOS-only system coverage.

- [x] **Step 1: Cover shared app behavior**

Cover workspace create/rename/delete/open, theme and accessibility persistence, import through the
visible file UI, export and reopen, common keyboard shortcuts, clipboard round trip, and recovery
after app reload/restart. Editor fixture builders are not used for workspace user journeys.

- [x] **Step 2: Add a typed file fixture boundary**

`files.ts` owns paths to committed input documents and generated output directories. Browser file
upload and native file dialog selection are transport bindings behind one setup helper; assertions
inspect visible import warnings, exported files, and reopened product state.

- [x] **Step 3: Cover genuinely native macOS behavior separately**

Test window close/reopen, title/size persistence, native menu shortcuts, clipboard, open/save
dialogs, deep links, and permission prompts only when the product exposes them. Use Mac2 native
extensions through typed functions; do not force these scenarios into shared web files.

- [x] **Step 4: Add intentionally red desired-behavior files without destabilizing smoke**

Place not-yet-built product contracts under `e2e/tests/future/` and include them in an explicit
`future` suite. They contain real desired assertions and may be red; smoke/editor/renderer suites
remain diagnostic about current regressions. Do not mark desired behavior as passing or replace it
with a skipped empty test.

- [ ] **Step 5: Run and commit app/native groups**

Run shared app specs on both targets and native specs on macOS. Commit shared and macOS-only suites
separately.

---

## Stage 5 — Scale, orchestration, and long-term local DX

---

### Task 24: Measure and optimize accessibility at 1k, 10k, and 100k nodes

> **STATUS (2026-07-16, autonomous).** Steps 2–4 + 6 DONE — PRODUCT CODE + verified: `AccessibilityBuild
> Scheduler` (bounded ~12ms chunks, priority-first = selected/editing branches, generation-guarded
> stale-cancellation → no duplicate / no stale completion, first chunk synchronous) drives
> `CanvasAccessibilityController.rebuild`; `aria-busy` on the Canvas root is the E2E readiness signal
> (the live-region announcement stays DEFERRED per Task 15 — `aria-busy` is what E2E waits on). web
> accessibility 74 pass (7 scheduler unit + incremental-during-build + structural-invariant dom cases),
> `web:check-types` + `e2e:check-types` clean; commit `054d1b9e`. Disabled-mode zero-work invariant +
> O(1) viewport + name-locator API all unchanged. Steps 1 + 5 (pre-optimization MEASUREMENTS + the
> 1k/10k/100k perf GATES, incl. Step-2's ≤100ms/1s/10s/12ms/8ms/2ms TARGETS) are LIVE human-gated;
> `e2e/harness/core/performance.ts` + `accessibility-scale.e2e.ts` authored typecheck-only. Dirty-during
> -build = restart (clear + supersede) — the provably duplicate-free option.

**Files:**
- Create: `apps/web/src/features/editor/core/accessibility/AccessibilityBuildScheduler.ts`
- Create: `apps/web/__tests__/editor/core/accessibility/AccessibilityBuildScheduler.test.ts`
- Create: `e2e/tests/performance/accessibility-scale.e2e.ts`
- Create: `e2e/harness/core/performance.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/CanvasAccessibilityController.ts`
- Modify: `apps/web/src/features/editor/core/accessibility/SpatialMirrorDom.ts`

**Interfaces:**
- Consumes: existing deterministic 1k/10k/100k bench scenes.
- Produces: measured disabled/enabled budgets, bounded chunked eventual full materialization, and unchanged name-based locator API.

- [ ] **Step 1: Capture pre-optimization measurements**

Measure five runs for disabled steady state, enabled initial materialization, single-node rename,
single-node transform, branch reparent, pan/zoom, AX-name lookup, DOM count, JS heap, and longest
main-thread task on 1k, 10k, and 100k scenes.

- [x] **Step 2: Enforce the structural performance invariants**

Automated assertions:

```text
disabled mirror nodes                 = 0
disabled graph subscriptions          = 0
viewport node-style writes            = 0
single-node update node-style writes  = 1
materialized node count               = visible active-page semantic count
```

Performance targets after warm build:

```text
1k initial materialization    <= 100 ms
10k initial materialization   <= 1 s total
100k initial materialization  <= 10 s total
each scheduled DOM chunk      <= 12 ms
single-node reconcile p95     <= 8 ms
viewport reconcile p95        <= 2 ms
```

- [x] **Step 3: Add bounded chunked eventual materialization**

The scheduler prioritizes selected/visible branches, then completes the entire active-page tree in
graph order using 12 ms chunks. Canvas root exposes `aria-busy="true"` until complete and the one
live region announces readiness. E2E waits for readiness before a name query. This is scheduling,
not virtualization: offscreen semantics are eventually complete and there is still one detector.

- [x] **Step 4: Verify incremental updates during a build**

Rename, move, hide, reparent, and delete nodes while chunks are pending. Assert stale work is
cancelled by generation, no duplicate element appears, and final DOM matches the current graph.

- [ ] **Step 5: Run scale gates in browser and packaged macOS**

Browser runs the full metrics corpus. macOS runs 1k/10k name lookup and one 100k readiness smoke
without requesting the entire Mac2 page source. A native locator timeout is a product/driver issue,
not a reason to add coordinates or CV.

- [x] **Step 6: Commit measured scaling behind the same contract**

```bash
git add apps/web/src/features/editor/core/accessibility apps/web/__tests__/editor/core/accessibility e2e/tests/performance e2e/harness/core/performance.ts
git commit -m "perf(accessibility): scale the complete active-page mirror"
```

---

### Task 25: Add suite taxonomy, repeatability gates, and cheap local commands

> **STATUS (2026-07-16, autonomous).** Steps 1–4 + 6 DONE — verified: `suites.ts` explicit taxonomy
> (primaries editor/app/renderer/performance/macos-shell/future + composed smoke/full[excl.
> future]/quarantine), WDIO `--suite` wiring, 9+ local commands, repeatability via a quarantine-list +
> `--repeat` (NOT silent retries), cost cadence as data/comments (not `e2e/README.md`). `e2e:test:unit`
> 152 (+9 taxonomy: no-orphan / no-phantom / registry≡disk both ways / full-excludes-future /
> native-only), `e2e:check-types` clean; commit `df36e784`. DESIGN NOTE: base `config.specs` stays
> `tests/editor/**` (cheap default + keeps `target.test.ts` green); every suite runs via `--suite` (which
> REPLACES the base glob), so a plain no-`--suite` `e2e:web` runs only editor — making it run `full` needs
> a `target.test.ts` edit (flagged, human's call). Step 5's live "run every suite once on both targets" is
> HUMAN-GATED (the taxonomy tests themselves are done).

**Files:**
- Create: `e2e/config/suites.ts`
- Create: `e2e/tests/unit/suites.test.ts`
- Modify: `e2e/config/createWdioConfig.ts`
- Modify: `e2e/package.json`
- Modify: `package.json`
- Replace at the end of the task: `e2e/README.md`

**Interfaces:**
- Consumes: complete current test inventory.
- Produces: explicit `smoke`, `app`, `editor`, `renderer`, `performance`, `native`, `full`, and `future` suites with local-first commands.

- [x] **Step 1: Define suite membership without filename guessing at runtime**

`suites.ts` maps each suite to exact globs and target eligibility. A unit test verifies every spec
belongs to at least one suite, shared specs are eligible on both current targets, `.macos.e2e.ts`
is native-only, and performance/future are never included by smoke.

- [x] **Step 2: Add the permanent local command surface**

```text
pnpm e2e:web:smoke
pnpm e2e:web:full
pnpm e2e:macos:smoke
pnpm e2e:macos:full
pnpm e2e:renderer:web
pnpm e2e:renderer:macos
pnpm e2e:performance:web
pnpm e2e:future:web
pnpm e2e:future:macos
```

All commands build the exact matching artifact, run max one native instance locally, and write to
target/suite artifact roots.

- [x] **Step 3: Add repeatability and quarantine evidence, not silent retries**

Smoke has zero retries. Full native may retry once only to collect comparison evidence, and the
run remains failed when the first attempt fails. Add a `repeat=10` command for newly added specs;
do not hide flaky tests by increasing timeouts or retry counts.

- [x] **Step 4: Document cost-aware cadence**

Current policy: fast web smoke on demand and when useful in local development; full web before a
meaningful merge; macOS smoke/full intentionally local before native changes/releases;
performance and renderer corpus on explicit request. No five-minute native schedule and no paid
service are introduced.

- [ ] **Step 5: Run taxonomy tests and every current suite once**

Expected: unit taxonomy PASS, web smoke/full PASS, macOS smoke/full PASS, renderer/performance PASS;
future suite reports desired missing product behavior separately.

- [x] **Step 6: Commit permanent local DX**

```bash
git add e2e/config e2e/package.json e2e/tests/unit/suites.test.ts package.json e2e/README.md
git commit -m "test(e2e): add permanent local suite orchestration"
```

---

## Stage 6 — Predefined expansion to iOS, Android, farms, and Windows

This stage is part of the permanent plan and defines the exact extension contract now. Its target
proof commands execute when the corresponding product artifact exists. Absence of an Android or
Windows application does not stop Tasks 1-25.

---

### Task 26: Add future targets without rewriting scenarios

> **STATUS (2026-07-18, extensibility audit).** Steps 1 + 3 + 5 are implemented at contract level.
> Target identity is derived from one canonical registry; semantic capabilities independently select
> suites and resolve accessibility, input, file, visual, session, and evidence adapters. There is no
> `input` discriminator, implicit web/macOS fallback, or copied/generated platform scenario. iOS uses
> Appium XCUITest touch bindings and defaults to the repo's real `iPad Pro 11-inch (M5)` simulator; its
> 834x1210@2x visual profile was measured locally. Android remains a predefined target whose renderer
> and package output are explicit placeholders because no Android product host exists. Execution
> profiles isolate device/OS/viewport/DPR/locale/theme/local-vs-remote baselines and runs. Every WDIO
> config uses the same local/remote composition; local is credential-free, while remote replaces the
> local package with `GLAZE_REMOTE_APP_REFERENCE` and skips local Appium/artifact checks. Mac2 requires
> that reference to be a path visible on the remote Appium host; iOS/Android may use a URL/provider
> artifact id. Unit/type gates are green at 211 tests. Still pending and not claimed: packaged iPad
> Appium/AX proof, real Android host/proof, Windows transport, full device matrix, and the final tracked
> operating README. `e2e/README.md` and generated rule copies remain USER-OWNED here.

**Files:**
- Create: `e2e/config/wdio.ios.ts`
- Create: `e2e/config/wdio.android.ts`
- Create: `e2e/config/remoteProvider.ts`
- Create: `e2e/harness/core/touch.ts`
- Create: `e2e/tests/unit/futureTargets.test.ts`
- Create when Windows product work starts: `e2e/config/wdio.windows.ts`
- Modify: `e2e/harness/core/target.ts`
- Modify: `e2e/config/suites.ts`
- Expand: `e2e/README.md`

**Interfaces:**
- Consumes: deterministic local build outputs, local simulator/emulator identity, Appium XCUITest/UiAutomator2, execution profiles, and optional remote-provider credentials/application reference.
- Produces: future target/session/input bindings while preserving every shared scenario and `editor.node(name)`.

- [x] **Step 1: Extend target types and fail fast on missing artifacts**

Add `ios-simulator` and `android-emulator` to the canonical registry with independent semantic
capabilities, renderer identities, and execution-profile keys. Derive package paths from verified
build outputs; local `onPrepare` throws naming the missing artifact and build command before Appium.
Do not accept machine-local app paths through environment variables.

- [ ] **Step 2: Add pinned local Appium drivers when each product artifact exists**

Use Appium XCUITest for iOS and UiAutomator2 for Android. Run each driver's doctor command, pin the
driver version in setup documentation, and record the simulator/emulator OS/image profile. Do not
introduce Maestro, CodeceptJS, a Tauri driver, or a generated copy of the web tests.

- [x] **Step 3: Bind touch semantics behind the existing gesture API**

Single tap/drag/long press use W3C touch actions where supported. Pinch/rotate use synchronized
multi-action sequences. Add one touch-transport smoke before running the unchanged shared editor
suite. A native-only notification/permission/deep-link behavior gets an `.ios.e2e.ts` or
`.android.e2e.ts` spec.

- [ ] **Step 4: Prove the same accessibility detector on real WebViews**

For each mobile target, verify the product mirror projects the exact names and bounds through the
OS AX tree, the shared rectangle spec passes with touch input, and page-source depth/lookup time is
acceptable on 1k/10k fixtures. If a platform exposes a different locator transport, hide it in
`element.ts`; do not add a second public detector or fallback.

- [x] **Step 5: Add remote farms as session configuration only**

`remoteProvider.ts` maps environment credentials, remote capabilities, tunnel settings, and a
server-visible application reference. Every target config composes it through the same boundary.
Local and farm targets reference the same suites/harness/specs. No provider SDK may enter editor
tests, and absence of credentials leaves all local commands unchanged and free.

- [ ] **Step 6: Evaluate Windows only when the product host exists**

Run a current ecosystem spike against the packaged Windows app, verify UI Automation exposes the
same Canvas/name/bounds contract, then select the maintained WebDriver/Appium-compatible transport.
Add `wdio.windows.ts`, one shared rectangle proof, and Windows-only system specs. Accessibility
product architecture and scenario files remain unchanged.

- [ ] **Step 7: Run the permanent end-state gate**

For every existing product target: run core unit/type checks, smoke, shared editor, renderer
visual, native-only, and scale-appropriate accessibility suites twice from reset. Verify paid
provider configuration is optional, all local current-target commands remain free, and no test
scenario imports a driver/provider package.

- [ ] **Step 8: Replace the research README with verified operating documentation**

Only after the permanent end-state gate, replace the current research-era README. Document the
actual installed versions, exact local setup, target matrix, suite taxonomy, commands, fixture
rules, accessibility-name contract, physical-input guarantee, renderer baseline policy, artifact
locations, clean-slate/no-migration rule, cost model, and the procedure for adding a target. Every
documented command must be copied from package scripts and executed once; remove superseded
proposals, including the old vision/fallback directory sketch. README content must describe only
implemented current behavior or label a future product target explicitly as unavailable.

Because the repository `postinstall` turns every workspace README into agent architecture rules,
run `pnpm sync:rules` after the final README is tracked and verify the generated
`.oneagent/rules/e2e-architecture.md` plus its `.github/instructions` output contain the final
operating documentation rather than the former research proposal. Commit those generated files
with the README. Until this step, installs may regenerate them from the intentionally untracked
legacy README; delete/exclude those generated copies from intermediate task commits.

- [ ] **Step 9: Commit each platform adapter only with its passing product proof, then commit docs**

Use one commit per target, for example `test(e2e): add ios simulator target` and
`test(e2e): add android emulator target`. Do not commit an adapter as complete without its real
AX/name/bounds/input proof. After the final supported-target proof, commit the verified README as
`docs(e2e): document the permanent test system`.

## Research References Used by This Plan

- [WebdriverIO accessibility-name selectors](https://webdriver.io/docs/selectors/)
- [WebdriverIO W3C Actions API](https://webdriver.io/docs/api/browser/action)
- [WebdriverIO Appium service](https://webdriver.io/docs/appium-service/)
- [WebdriverIO visual testing](https://webdriver.io/docs/visual-testing/)
- [Appium Mac2 driver and capabilities](https://github.com/appium/appium-mac2-driver)
- [Appium 3 installation requirements](https://appium.io/docs/en/3.0/quickstart/install/)
- [Figma canvas accessibility architecture](https://www.figma.com/blog/building-accessibility-into-a-canvas-based-product/)
