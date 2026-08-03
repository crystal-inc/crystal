# Escape Interaction Unwinding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make each physical Escape press unwind exactly one editor interaction state, preserving the canvas at its current visual state and only falling back to Move or deselection when no higher-priority state is active.

**Architecture:** `InteractionLayer` becomes the single owner of canvas Escape arbitration. Active input handlers return an explicit resolution describing whether pointer ownership is released and whether async finalization must lock further Escape progression; after active gestures, the layer handles idle edit mode, tool reset, and selection clearing in order. Product-owned overlays keep their local capture-phase Escape behavior, with image/SVG placement gaining an in-flight latch so a chosen placement cannot be cancelled or duplicated.

**Tech Stack:** TypeScript, React 19, Zustand, Vitest, Testing Library, the shared renderer interaction stack, and the product canvas state provider.

## Global Constraints

- Escape is not document undo and preserves the canvas as it appears when pressed.
- One physical non-repeated Escape press resolves at most one state.
- Active continuous gestures finish in place; `pointercancel`, lost capture, blur, page hiding, context changes, and reset retain cancellation semantics.
- Marquee consumes Escape without changing or ending the marquee.
- Tool reset always means `move/move` and preserves selection.
- Idle `move/move` clears the entire selection directly; it never selects a common parent.
- Image/SVG placement is cancellable before location choice and non-cancellable after insertion starts.
- Reconnecting Pen to a committed open-path endpoint remains out of scope and is marked explicitly at the endpoint-resolution boundary.
- Web and native use the same renderer-owned Escape path; do not add host-specific branches.

---

## File Structure

- `packages/renderer/src/interactions/InteractionLayer.ts` — defines the Escape resolution contract, owns the one-state dispatcher, pointer release, async lock, and idle fallbacks.
- `packages/renderer/src/interactions/CanvasInteraction.ts` — allows nested canvas interactions to expose async pointer finalization honestly.
- `packages/renderer/src/interactions/handlers/SelectionHandler.ts` — maps active selection gestures to finish-in-place, consumes marquee unchanged, and cancels an uncommitted Shift-click.
- `packages/renderer/src/interactions/handlers/NavigationHandler.ts` — stops an active Hand pan in place.
- `packages/renderer/src/interactions/gestures/PathEditInteraction.ts` — removes its competing direct Escape cancellation so the coordinator owns path-drag finalization.
- `packages/renderer/src/interactions/handlers/CreationHandler.ts` — finalizes box/linear/text creation on Escape without returning to Move.
- `packages/renderer/src/interactions/handlers/PenCreationHandler.ts` — commits valid staged paths or drops a one-point draft while leaving Pen active.
- `packages/renderer/src/interactions/handlers/PencilCreationHandler.ts` — finalizes a valid freehand path in place while leaving Pencil active.
- `packages/client/product/src/features/editor/core/hooks/useSelectionShortcuts.ts` — removes the old parent-bubbling Escape owner while leaving selection-navigation shortcuts intact.
- `packages/client/product/src/features/editor/ui/editor/canvas/EditorImagePlacer.tsx` — distinguishes location selection from insertion in flight and consumes Escape during the latter.
- Existing renderer and product tests listed in each task — exercise behavior at the narrowest owning boundary.

---

### Task 1: Central Escape Arbitration

**Files:**
- Modify: `packages/renderer/src/interactions/InteractionLayer.ts`
- Modify: `packages/renderer/src/interactions/CanvasInteraction.ts`
- Test: `packages/renderer/__tests__/interactions/InteractionLayer.test.ts`

**Interfaces:**
- Produces: `EscapeContext = { pointerEvent: PointerEvent; canvas: HTMLCanvasElement }`.
- Produces: `EscapeResolution = { releasePointer: boolean; task?: Promise<void> }`.
- Produces: `InputHandler.onEscape(context: EscapeContext): EscapeResolution` with the base implementation consuming an active pointer stream without releasing it.
- Consumes: existing `CanvasStateProvider` methods `getEditingState`, `getEditingPathId`, `getActiveTool`, `setEditingPathId`, `setActiveSubTool`, `getSelection`, and `clearSelection`.

- [ ] **Step 1: Extend the InteractionLayer harness and write failing arbitration tests**

Add mutable tool, edit, and selection state plus a captured keyboard listener to the existing `context()` harness. Add tests equivalent to:

```ts
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

class EscapeHandler extends MockHandler {
  constructor(private readonly resolution: EscapeResolution) {
    super(10, true);
  }
  override onEscape(): EscapeResolution {
    return this.resolution;
  }
}

it('unwinds creation tool, then selection, one Escape press at a time', () => {
  const ctx = context({
    activeTool: { activeTool: 'shapes', activeSubTool: 'rect' },
    selectedIds: ['shape-1'],
  });
  const layer = createLayer();
  layer.initAll(ctx as never);

  ctx.pressEscape();
  expect(ctx.activeTool()).toEqual({ activeTool: 'move', activeSubTool: 'move' });
  expect(ctx.selectedIds()).toEqual(['shape-1']);

  ctx.pressEscape();
  expect(ctx.selectedIds()).toEqual([]);
});

it('ignores repeated Escape keydown events', () => {
  const ctx = context({ activeTool: { activeTool: 'move', activeSubTool: 'hand' } });
  const layer = createLayer();
  layer.initAll(ctx as never);

  ctx.pressEscape({ repeat: true });
  expect(ctx.activeTool()).toEqual({ activeTool: 'move', activeSubTool: 'hand' });
});

it('consumes Escape while active finalization is pending', async () => {
  const pending = deferred<void>();
  const handler = new EscapeHandler({ releasePointer: true, task: pending.promise });
  const ctx = context({ selectedIds: ['shape-1'] });
  const layer = createLayer();
  layer.register(handler);
  layer.initAll(ctx as never);
  layer.route(pointer('pointerdown', 1, 1), ctx.canvas);

  ctx.pressEscape();
  ctx.pressEscape();
  expect(ctx.selectedIds()).toEqual(['shape-1']);

  pending.resolve();
  await pending.promise;
  ctx.pressEscape();
  expect(ctx.selectedIds()).toEqual([]);
});
```

Also cover: editable DOM targets decline to local UI; text editing exits before tool reset; idle path editing exits before tool reset; idle `move/move` with no selection is a no-op; nested and mixed-parent selections clear directly; a late pointerup after Escape release is ignored.

- [ ] **Step 2: Run the InteractionLayer tests and verify the new cases fail for the missing coordinator**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/InteractionLayer.test.ts
```

Expected: FAIL because `onEscape`, keyboard arbitration, async locking, and the ordered fallbacks do not exist.

- [ ] **Step 3: Add the explicit Escape contract and coordinator**

Add these public interaction types:

```ts
export interface EscapeContext {
  pointerEvent: PointerEvent;
  canvas: HTMLCanvasElement;
}

export interface EscapeResolution {
  releasePointer: boolean;
  task?: Promise<void>;
}
```

Update `InputHandler` and `BaseInputHandler`:

```ts
onEscape(_context: EscapeContext): EscapeResolution {
  return { releasePointer: false };
}
```

Register one keyboard listener in `InteractionLayer.initAll` before plugin initialization. Its plain-Escape path must:

```ts
if (event.defaultPrevented || event.repeat || !isPlainEscape(event)) return;
if (isEditableTarget(event.target)) return;
event.preventDefault();

if (this.escapeTaskPending) return;
if (this.activeHandler) {
  const resolution = this.activeHandler.onEscape(this.escapeContext());
  if (resolution.releasePointer) this.clearActive();
  this.trackEscapeTask(resolution.task);
  return;
}
if (state.getEditingState().nodeId !== null) {
  this.context?.textEditing?.exitEditing();
  return;
}
if (state.getEditingPathId() !== null) {
  state.setEditingPathId(null);
  return;
}
const tool = state.getActiveTool();
if (tool.activeTool !== 'move' || tool.activeSubTool !== 'move') {
  state.setActiveSubTool('move', 'move');
  return;
}
if (state.getSelection().selectedIds.size > 0) state.clearSelection();
```

Build the synthetic pointer release from the last active pointer event, clear layer ownership before awaiting async work, and keep `escapeTaskPending` true until the tracked promise settles or rejects. Log rejection once and always release the lock in `finally`. Unsubscribe the keyboard listener in `destroy()`.

Update `CanvasInteraction.onPointerUp` and `InputHandler.onPointerUp` to return `void | Promise<void>` so nested commits can be propagated instead of silently detached.

- [ ] **Step 4: Re-run the focused tests**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/InteractionLayer.test.ts
```

Expected: PASS, including async lock and late-pointerup cases.

- [ ] **Step 5: Commit the arbitration foundation**

```bash
git add packages/renderer/src/interactions/InteractionLayer.ts packages/renderer/src/interactions/CanvasInteraction.ts packages/renderer/__tests__/interactions/InteractionLayer.test.ts
git commit -m "feat(renderer): coordinate Escape state unwinding"
```

---

### Task 2: Existing-Node Gestures, Marquee, and Hand Pan

**Files:**
- Modify: `packages/renderer/src/interactions/handlers/SelectionHandler.ts`
- Modify: `packages/renderer/src/interactions/handlers/NavigationHandler.ts`
- Modify: `packages/renderer/src/interactions/gestures/PathEditInteraction.ts`
- Test: `packages/renderer/__tests__/interactions/SelectionHandler.test.ts`
- Test: `packages/renderer/__tests__/interactions/PathEditInteraction.test.ts`
- Test: `packages/renderer/__tests__/interactions/InteractionLayer.test.ts`

**Interfaces:**
- Consumes: `EscapeContext` and `EscapeResolution` from Task 1.
- Produces: `SelectionHandler.onEscape`, which returns the nested interaction's terminal promise and only retains pointer ownership for marquee.
- Produces: `NavigationHandler.onEscape`, which stops an active pan and releases pointer ownership.

- [ ] **Step 1: Write failing gesture-specific Escape tests**

Exercise the real handlers through pointer down/move, then call their coordinator-facing `onEscape` method. Cover:

```ts
function escapeContext(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
): EscapeContext {
  return {
    canvas,
    pointerEvent: new PointerEvent('pointerup', { clientX, clientY }),
  };
}

it('finishes node drag at the current preview instead of reverting it', async () => {
  const h = setup(['a']);
  h.handler.onPointerDown(pointerDown(50, 50), h.canvas);
  h.handler.onPointerMove(pointerMove(90, 70), h.canvas);

  const resolution = h.handler.onEscape(escapeContext(h.canvas, 90, 70));
  await resolution.task;

  expect(h.graph.getNode('a')?.components.transform).toMatchObject({ x: 40, y: 20 });
  expect(resolution.releasePointer).toBe(true);
});

it('consumes Escape without ending an active marquee', () => {
  const h = setup();
  beginMarquee(h);
  const resolution = h.handler.onEscape(escapeContext(h.canvas, 80, 80));

  expect(resolution).toEqual({ releasePointer: false });
  expect(h.handler.marquee).not.toBeNull();
});
```

Add equivalent assertions for resize/rotate, corner-radius adjustment, and path vertex/handle drag: the current preview commits once. Add a pending Shift-click case that clears the pending toggle without changing selection. Add Hand-pan coverage proving the viewport stays at its latest coordinates and the cursor resets. Keep pointer-cancel tests proving those paths still revert.

- [ ] **Step 2: Run focused tests and verify they fail under direct Escape cancellation/no handler support**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/SelectionHandler.test.ts __tests__/interactions/PathEditInteraction.test.ts __tests__/interactions/InteractionLayer.test.ts
```

Expected: FAIL because selection/navigation handlers do not expose Escape finalization and `PathEditInteraction` still owns a competing cancel-on-Escape listener.

- [ ] **Step 3: Route active selection gestures through pointer-release finalization**

Implement `SelectionHandler.onEscape` with three explicit branches:

```ts
onEscape({ pointerEvent }: EscapeContext): EscapeResolution {
  if (this.pendingShiftToggleId !== null) {
    this.clearPendingShiftState();
    return { releasePointer: true };
  }
  if (this.activeInteraction === this.marqueeInteraction) {
    return { releasePointer: false };
  }
  const interaction = this.activeInteraction;
  this.activeInteraction = null;
  if (!interaction) return { releasePointer: true };
  return {
    releasePointer: true,
    task: Promise.resolve(interaction.onPointerUp(pointerEvent)),
  };
}
```

Extract the pending Shift cleanup used by both Escape and pointercancel so Escape never toggles a not-yet-applied selection. Return/await nested `onPointerUp` promises from the normal `SelectionHandler.onPointerUp` path too.

Delete the direct Escape cancellation branch from `PathEditInteraction` while retaining Delete/Backspace vertex behavior. This ensures path-drag Escape reaches `onPointerUp` and commits the visible preview.

Implement `NavigationHandler.onEscape` by calling its existing pan terminal path and returning `{ releasePointer: true }`; an idle Hand tool is handled later by the tool fallback.

- [ ] **Step 4: Re-run gesture tests**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/SelectionHandler.test.ts __tests__/interactions/PathEditInteraction.test.ts __tests__/interactions/InteractionLayer.test.ts
```

Expected: PASS with finish-in-place for document gestures, no-op marquee Escape, and unchanged pointer-cancel behavior.

- [ ] **Step 5: Commit existing-node gesture behavior**

```bash
git add packages/renderer/src/interactions/handlers/SelectionHandler.ts packages/renderer/src/interactions/handlers/NavigationHandler.ts packages/renderer/src/interactions/gestures/PathEditInteraction.ts packages/renderer/__tests__/interactions/SelectionHandler.test.ts packages/renderer/__tests__/interactions/PathEditInteraction.test.ts packages/renderer/__tests__/interactions/InteractionLayer.test.ts
git commit -m "feat(renderer): finish active gestures on Escape"
```

---

### Task 3: Box, Linear, and Text Creation

**Files:**
- Modify: `packages/renderer/src/interactions/handlers/CreationHandler.ts`
- Test: `packages/renderer/__tests__/interactions/handlers/CreationHandler.test.ts`
- Test: `packages/renderer/__tests__/interactions/handlers/CreationHandler.click.test.ts`

**Interfaces:**
- Consumes: `EscapeContext` and `EscapeResolution` from Task 1.
- Produces: `CreationHandler.onEscape`, which finalizes through the same atomic path as pointer release but passes `returnToMove: false`.

- [ ] **Step 1: Replace the cancel-on-Escape expectation with failing finish-in-place tests**

Change the current `Escape mid-draw removes the ghost and creates no node` test to assert:

```ts
it('Escape mid-draw commits the visible shape once and keeps its tool active', async () => {
  h.handler.onPointerDown(down(10, 10), canvas);
  h.handler.onPointerMove(move(60, 80), canvas);

  const resolution = h.handler.onEscape(escapeContext(canvas, 60, 80));
  await resolution.task;

  expect(h.graph.getAllNodes().size).toBe(1);
  expect(h.commit).toHaveBeenCalledTimes(1);
  expect(h.localScene.isEmpty()).toBe(true);
  expect(h.setActiveTool).not.toHaveBeenCalled();
  expect(resolution.releasePointer).toBe(true);
});
```

Add table-driven coverage for frame, section, slice, rect, ellipse, polygon, star, line, arrow, and text-box drag creation. Add a below-threshold case proving Escape matches click-release creation, a text case proving creation enters editing without resetting the tool, and a delayed/rejected commit case proving cleanup and no duplicate commit. Retain pointercancel tests expecting no document mutation.

- [ ] **Step 2: Run creation tests and verify they fail with current cancellation behavior**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts
```

Expected: FAIL because the current keyboard subscription calls `cancelCreation()` and every successful release unconditionally calls `setActiveTool('move')`.

- [ ] **Step 3: Share release finalization while parameterizing post-create tool behavior**

Remove `unsubEscape`, `onKeyDown`, and `cancelCreation`'s Escape-only call site. Keep `cancelCreation()` for destructive lifecycle cancellation.

Refactor release handling around an explicit option:

```ts
interface CreationFinishOptions {
  returnToMove: boolean;
}

onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): Promise<void> {
  return this.finishPointerSequence(event, canvas, { returnToMove: true });
}

onEscape({ pointerEvent, canvas }: EscapeContext): EscapeResolution {
  return {
    releasePointer: true,
    task: this.finishPointerSequence(pointerEvent, canvas, { returnToMove: false }),
  };
}
```

Thread `returnToMove` through click text, viewport-box, linear-segment, and drag commit completion. Guard every `state.setActiveTool('move')` in this handler with the option while preserving selection and text-editor entry. Do not change `pointercancel`: it must still cancel the gesture and clear the ghost without a commit.

- [ ] **Step 4: Re-run creation tests**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts
```

Expected: PASS for Escape finish-in-place, tool preservation, click equivalence, and unchanged cancellation.

- [ ] **Step 5: Commit creation finalization**

```bash
git add packages/renderer/src/interactions/handlers/CreationHandler.ts packages/renderer/__tests__/interactions/handlers/CreationHandler.test.ts packages/renderer/__tests__/interactions/handlers/CreationHandler.click.test.ts
git commit -m "feat(renderer): settle creation gestures on Escape"
```

---

### Task 4: Pen and Pencil Escape Semantics

**Files:**
- Modify: `packages/renderer/src/interactions/handlers/PenCreationHandler.ts`
- Modify: `packages/renderer/src/interactions/handlers/PencilCreationHandler.ts`
- Test: `packages/renderer/__tests__/interactions/PenCreationHandler.ghost.test.ts`
- Test: `packages/renderer/__tests__/interactions/PenCreationHandler.test.ts`
- Test: `packages/renderer/__tests__/interactions/PencilCreationHandler.ghost.test.ts`
- Test: `packages/renderer/__tests__/interactions/PencilCreationHandler.test.ts`

**Interfaces:**
- Consumes: `EscapeContext` and `EscapeResolution` from Task 1.
- Produces: Pen and Pencil `onEscape` implementations that preserve their active tool.

- [ ] **Step 1: Write failing Pen/Pencil state-count tests**

Add Pen tests for zero, one, two, and three staged points:

```ts
it('Escape commits a valid open path and leaves Pen active', async () => {
  click(handler, canvas, 10, 10);
  click(handler, canvas, 80, 30);

  const resolution = handler.onEscape(escapeContext(canvas, 80, 30));
  await resolution.task;

  expect(harness.graph.getAllNodes().size).toBe(1);
  expect(harness.state.setActiveTool).not.toHaveBeenCalled();
});

it('Escape drops a one-point Pen draft without a document write', async () => {
  click(handler, canvas, 10, 10);
  const resolution = handler.onEscape(escapeContext(canvas, 10, 10));
  await resolution.task;
  expect(harness.state.commit).not.toHaveBeenCalled();
  expect(harness.localScene.isEmpty()).toBe(true);
});
```

Add Pencil tests proving two or more sampled points commit once and preserve Pencil, while a single sample drops the invalid draft. Preserve all pointer-cancel cases as destructive cancellation. Assert Enter and click-first-point closure retain their existing post-finish behavior unless explicitly driven by Escape.

- [ ] **Step 2: Run path-creation tests and verify the new Escape cases fail**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/PenCreationHandler.test.ts __tests__/interactions/PenCreationHandler.ghost.test.ts __tests__/interactions/PencilCreationHandler.test.ts __tests__/interactions/PencilCreationHandler.ghost.test.ts
```

Expected: FAIL because Pen handles Escape inside its own listener and resets to Move, while Pencil has no finish-in-place Escape path.

- [ ] **Step 3: Move Pen/Pencil Escape into the shared contract**

For Pen, keep the keyboard subscription for Enter, Backspace, and Mod+Z, but remove Escape from that direct listener. Parameterize `finishPath`:

```ts
private async finishPath(returnToMove: boolean): Promise<void> {
  // existing validation and commit
  if (returnToMove) this.context.state.setActiveTool('move');
}

onEscape(): EscapeResolution {
  return { releasePointer: true, task: this.finishPath(false) };
}
```

At the start-of-drawing endpoint decision, add the explicit deferred-feature marker requested by the design:

```ts
// TODO(pen-resume-open-path): hit-test committed open-path endpoints and append
// to the existing path node instead of always allocating a fresh draft node.
```

For Pencil, extract its current pointer-release body into `finishStroke(returnToMove: boolean)`, call it with `true` from pointer release and `false` from `onEscape`, and keep `onCancel` destructive.

- [ ] **Step 4: Re-run Pen/Pencil tests**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/PenCreationHandler.test.ts __tests__/interactions/PenCreationHandler.ghost.test.ts __tests__/interactions/PencilCreationHandler.test.ts __tests__/interactions/PencilCreationHandler.ghost.test.ts
```

Expected: PASS for one-point discard, valid-path commit, tool preservation, and lifecycle cancellation.

- [ ] **Step 5: Commit path-creation behavior**

```bash
git add packages/renderer/src/interactions/handlers/PenCreationHandler.ts packages/renderer/src/interactions/handlers/PencilCreationHandler.ts packages/renderer/__tests__/interactions/PenCreationHandler.ghost.test.ts packages/renderer/__tests__/interactions/PenCreationHandler.test.ts packages/renderer/__tests__/interactions/PencilCreationHandler.ghost.test.ts packages/renderer/__tests__/interactions/PencilCreationHandler.test.ts
git commit -m "feat(renderer): unwind Pen and Pencil with Escape"
```

---

### Task 5: Product Shortcut Ownership and Image/SVG In-Flight Placement

**Files:**
- Modify: `packages/client/product/src/features/editor/core/hooks/useSelectionShortcuts.ts`
- Modify: `packages/client/product/src/features/editor/ui/editor/canvas/EditorImagePlacer.tsx`
- Modify: `packages/client/product/__tests__/editor/shortcuts/selectionNavigation.dom.test.tsx`
- Create: `packages/client/product/__tests__/editor/ui/editor/EditorImagePlacer.dom.test.tsx`

**Interfaces:**
- Consumes: renderer-owned idle selection/tool fallbacks from Task 1 through the existing `CanvasStateProvider`.
- Produces: product-local image placement states `choosing-location` and `inserting`, with capture-phase Escape consuming both but cancelling only the first.

- [ ] **Step 1: Write failing product tests for shortcut ownership and insertion latching**

Remove the two tests that encode parent bubbling from `useSelectionShortcuts`; replace them with a test proving this hook no longer mutates selection on Escape while Tab/Cmd+A remain unchanged.

Create a component test with a deferred `insertNodeAtPoint` mock:

```tsx
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function imageDrop(): PendingDrop {
  return {
    kind: 'image',
    payload: { src: 'data:image/png;base64,AA==', naturalWidth: 20, naturalHeight: 10 },
  };
}

it('cancels before location choice but ignores Escape after insertion starts', async () => {
  const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
  mockedInsertNodeAtPoint.mockReturnValue(insertion.promise);
  useToolStore.getState().setPendingDrop(imageDrop());
  const { container } = render(<EditorImagePlacer />);

  const placementSurface = container.querySelector('.absolute.inset-0')!;
  fireEvent.click(placementSurface);
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.click(placementSurface);

  expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
  insertion.resolve({ ok: true, data: { nodeId: 'image-1' } });
  await waitFor(() => expect(mockedSelect).toHaveBeenCalledWith('image-1'));
});
```

Add a separate pre-location Escape test expecting `pendingDrop` to become `null` with no insertion call. Add rejected insertion coverage proving the latch is released without resurrecting pending placement or leaking an unhandled promise.

- [ ] **Step 2: Run product tests and verify they fail**

Run:

```bash
pnpm --filter @repo/product exec vitest run __tests__/editor/shortcuts/selectionNavigation.dom.test.tsx __tests__/editor/ui/editor/EditorImagePlacer.dom.test.tsx
```

Expected: FAIL because selection bubbling still owns Escape and placement remains cancellable/clickable until its async insert settles.

- [ ] **Step 3: Remove product selection Escape and add an insertion latch**

Delete only the Escape branch and `uniqueParentOrClear` import from `useSelectionShortcuts`; do not change Cmd+A, Tab, align, or distribute behavior.

In `EditorImagePlacer`, capture the pending drop immediately and transition before awaiting:

```ts
const [isInserting, setIsInserting] = useState(false);
const insertingRef = useRef(false);

async function placeNode(clientX: number, clientY: number) {
  if (!pendingDrop || insertingRef.current) return;
  const placement = pendingDrop;
  insertingRef.current = true;
  setIsInserting(true);
  setPendingDrop(null);
  try {
    const { x, y } = toWorldPoint(clientX, clientY, viewport);
    const node =
      placement.kind === 'image'
        ? buildImageNode(
            placement.payload.src,
            placement.payload.naturalWidth,
            placement.payload.naturalHeight,
            x,
            y,
            viewport.scale,
          )
        : {
            ...placement.payload.tree,
            components: {
              ...placement.payload.tree.components,
              transform: {
                ...placement.payload.tree.components.transform,
                x,
                y,
              },
            },
          };
    const result = await insertNodeAtPoint({ worldX: x, worldY: y, node });
    if (result.ok) select(result.data!.nodeId);
  } catch (error) {
    console.error('[EditorImagePlacer] placement failed', error);
  } finally {
    insertingRef.current = false;
    setIsInserting(false);
  }
}
```

Keep the capture-phase key listener enabled for `pendingDrop !== null || isInserting`. On Escape, call `preventDefault()` and `stopPropagation()`; clear `pendingDrop` only when `insertingRef.current` is false. Render the clickable placement surface only while `pendingDrop` exists, so choosing a location immediately prevents duplicate clicks.

- [ ] **Step 4: Re-run product tests**

Run:

```bash
pnpm --filter @repo/product exec vitest run __tests__/editor/shortcuts/selectionNavigation.dom.test.tsx __tests__/editor/ui/editor/EditorImagePlacer.dom.test.tsx
```

Expected: PASS for pre-location cancellation, non-cancellable in-flight insertion, duplicate-click prevention, and unchanged non-Escape shortcuts.

- [ ] **Step 5: Commit product ownership changes**

```bash
git add packages/client/product/src/features/editor/core/hooks/useSelectionShortcuts.ts packages/client/product/src/features/editor/ui/editor/canvas/EditorImagePlacer.tsx packages/client/product/__tests__/editor/shortcuts/selectionNavigation.dom.test.tsx packages/client/product/__tests__/editor/ui/editor/EditorImagePlacer.dom.test.tsx
git commit -m "feat(product): preserve in-flight placement on Escape"
```

---

## Final Verification

- [ ] **Step 1: Run all focused Escape suites together**

Run:

```bash
pnpm --filter @repo/renderer exec vitest run __tests__/interactions/InteractionLayer.test.ts __tests__/interactions/SelectionHandler.test.ts __tests__/interactions/PathEditInteraction.test.ts __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts __tests__/interactions/PenCreationHandler.test.ts __tests__/interactions/PenCreationHandler.ghost.test.ts __tests__/interactions/PencilCreationHandler.test.ts __tests__/interactions/PencilCreationHandler.ghost.test.ts
pnpm --filter @repo/product exec vitest run __tests__/editor/shortcuts/selectionNavigation.dom.test.tsx __tests__/editor/ui/editor/EditorImagePlacer.dom.test.tsx
```

Expected: all focused tests PASS with no unhandled promise warnings.

- [ ] **Step 2: Run full renderer/product tests, type checks, and lint**

Run:

```bash
pnpm --filter @repo/renderer test
pnpm --filter @repo/product test
pnpm --filter @repo/renderer check-types
pnpm --filter @repo/product check-types
pnpm --filter @repo/renderer lint
pnpm --filter @repo/product lint
```

Expected: all commands exit 0 with no warnings introduced by the change.

- [ ] **Step 3: Inspect the final diff for contract drift**

Run:

```bash
git diff --check
git status --short
git diff --stat HEAD~5..HEAD
```

Confirm that host-specific code, unrelated selection navigation, and committed-path continuation were not added. Confirm the explicit Pen continuation marker is the only deferred item introduced.
