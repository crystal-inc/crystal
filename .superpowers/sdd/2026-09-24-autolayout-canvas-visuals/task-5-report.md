# Task 5 report — exact Auto Layout insertion slot

Status: implemented; focused verification passes. Base: `be99a0ba935b452e0575fd9eeb5a243557437a1d`. Branch: `codex/autolayout-canvas-visuals`.

## Behavior and implementation

- `AutoLayoutInsertionPreview.ts` owns a context-scoped transient publisher. It stores the chosen parent, flow slot, final structural index and projected segment, requests render on publication/clear, and rejects locked/hidden/instance ancestry when read.
- Drag chooses a slot through the existing `resolveAutoLayoutInsertionIndex`. The same choice changes the merged flow order; the saved order is replayed on commit. The marker structural index is the dragged node's index in that saved order, preserving existing hidden/absolute structural anchors.
- Marker projection uses Task 1 `insertionSegment` over the **full result of the same solver pass that publishes sibling reflow**, including the dragged child's reserved slot. This matters when a dragged child is alone on a Wrap row. No-op reorder still publishes the marker.
- Pointer insertion uses the inverse effective parent affine. Flow candidates use transformed reservation AABBs. Exact solver line membership is retained when removing dragged candidates, including negative counter gaps that collapse distinct rows onto identical coordinates.
- Auto Layout targeting now checks pointer containment in transformed frame axes, rejects hidden/locked/instance ancestry, and retains `canAcceptChildInGraph` and escape-lock checks for dragged nodes. Existing ordinary-container drop targeting remains the fallback. Axis lock and the current snapping mode are retained through dwell activation.
- Sibling reflow and Auto Layout commit transport use the parent's affine with the existing drag center transport convention, so rotated/skewed parents do not corrupt sibling local positions at commit.
- Creation chooses a pointer slot on press and captures the placement decision before threshold insertion. Direct creation and discrete clicks pass the stored structural index to `addNode`; discrete paths preserve that snapshot across their existing reset-before-commit behavior. Creation retains its initial insertion anchor during drag sizing, consistent with its existing threshold-authored insertion lifecycle.
- The collector emits Task 2 `insertion-slot` using established blue `0x0d99ffff` before the move-tool/selection-spacing visibility gate. ChromeProducer gathers this on every build, including creation tools with no spacing pointer. Marker clears on leave, target/dwell change, cancel, commit and gesture cleanup.
- No Grid changes.

## Tests and RED/GREEN evidence

Commands below ran from `/Users/kamilmoskala/.codex/worktrees/autolayout-canvas-visuals/crystal` with approved escalation for worktree mutations/tests.

1. `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts __tests__/interactions/autoLayoutInsertion.test.ts`
   - RED: 1 failed, 39 passed. New no-op reorder assertion expected a blue insertion mark; collector returned `[]`.
   - GREEN after publisher/drag integration: 40 passed.
2. `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/handlers/CreationHandler.test.ts`
   - RED: 1 failed, 88 passed. Active threshold creation returned no insertion preview.
   - First implementation exposed an extra factory call in the existing text test. Removed the unnecessary node construction from press-time target discovery; creation type policy suffices there.
3. `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts`
   - GREEN: 93 passed after direct creation integration and factory correction.
4. `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts`
   - RED: 4 failed, 25 passed. Horizontal/vertical/Wrap marker segment assertions and transformed parent projection exposed marker geometry derived from reservations with the dragged child removed.
   - GREEN: 29 passed after projecting the complete reflow result and correcting transformed sibling commit transport.
5. `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts __tests__/interactions/handlers/CreationHandler.test.ts`
   - RED: 4 failed, 126 passed. New click-creation tests showed the discrete reset discarded the saved index and appended instead of committing the shown slot.
   - `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/handlers/CreationHandler.test.ts` then passed all 96 tests after passing the captured decision into discrete creation options.
6. `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts __tests__/interactions/autoLayoutInsertion.test.ts __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts __tests__/render-core/chrome/ChromeProducer.test.ts __tests__/render-core/chrome/collectAutoLayoutCanvasChrome.test.ts __tests__/render-core/chrome/autoLayoutCanvasGeometry.test.ts`
   - 242 passed, 1 inherited contextual ChromeProducer label fixture failed; the new creation-tool insertion integration test passed.
7. `pnpm --filter=@repo/renderer exec vitest run __tests__/render-core/chrome/ChromeProducer.test.ts -t 'reads live pointer chrome and removes it after pointer leave'`
   - Confirmed RED on base HEAD versions of the collector, producer and test (temporarily restored with `git show HEAD:<path>` and original work-in-progress bytes restored in `finally`): 1 failed, 52 skipped.
   - Temporary diagnostic showed four quiet padding marks and only existing labels `240 × 120` / `Frame`. Fixture sent `AutoLayoutPointer.target: null`, which intentionally suppresses the computed handle hit after Task 4 hover arbitration. It nevertheless expected hovered padding label `10`.
   - Corrected the fixture to assert null-target suppression first, then publish the resolved `padding:top` hit as SelectionHandler does, retain the `10` label assertion, and verify leave cleanup. No production hover/arbitration behavior changed. GREEN: 1 passed, 53 skipped. Diagnostic removed.

## Final verification

`pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts __tests__/interactions/NodeDragInteraction.axisLock.test.ts __tests__/interactions/autoLayoutInsertion.test.ts __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts __tests__/render-core/chrome/ChromeProducer.test.ts __tests__/render-core/chrome/collectAutoLayoutCanvasChrome.test.ts __tests__/render-core/chrome/autoLayoutCanvasGeometry.test.ts`

Result: **8 files passed, 249 tests passed**, exit 0.

Coverage includes horizontal, vertical, Wrap, exact signed-overlap row membership, hidden/absolute structural anchors, empty parent, parent rotation/skew, no-op reorder, actual marker/merged-order/commit agreement, click and threshold creation, creation-tool ChromeProducer output, locked/instance/instance-ancestor rejection, root-only dragged child eligibility, leave/cancel/commit/dwell target transitions, and axis lock.

- `pnpm --filter=@repo/renderer check-types` — exit 0.
- `pnpm --filter=@repo/renderer lint` — exit 0. Earlier lint found one stale unused `FlexLayout` import; removed and reran the full renderer lint gate.
- `pnpm exec prettier --write` on the eight changed TypeScript files — completed.
- `git diff --check` — exit 0.

## Concerns / limits

No known failing focused tests or blocking implementation concerns remain. No browser/native visual smoke pass was performed; the projected geometry, encoded chrome producer output and gesture/commit behavior are covered by tests. The known-failing full renderer suite was not run, as instructed. Existing test-environment canvas/localStorage warnings and intentional rejected-creation error logs remain unchanged.

## Independent review — fix round 1

Review findings confirmed against `37830d9acc31f086daacc09b082dca21d3d71acb`:

1. Auto Layout-only target discovery ran before ordinary-frame targeting, overriding the correct depth/stacking winner. Replaced this with `findCanvasInsertionTarget`, a single reverse-order depth traversal for both frame kinds. Auto Layout candidates retain effective affine containment; ordinary candidates retain the previous point-containment (creation) or bounds-overlap threshold (drag) rule. Child eligibility and escape-lock checks remain in the drag traversal. Both creation's press preview and its real insertion resolve through this same target traversal.
2. A pending dwell flushed on pointerup only reparented/published translation and skipped slot selection/reflow. Both timer expiry and pointerup flush now call `enterPreviewParent`, which runs the full existing drag placement path. The regression also exposed two incoming-child details: an apparently identical merged order still needs an explicit commit intent because `moveNode` defaults to append; and LocalScene reparent claims read their insertion index from `reparent(id, parentId, index)`, not `reorder(id, index)`. Incoming children now splice into the chosen structural insertion index, publish that fractional index through the reparent claim, and retain the intended order for commit. Existing same-parent reorder still preserves excluded siblings in fixed structural slots.

Added eight regressions: nested/foreground ordinary targets for drag; nested/foreground ordinary targets for click and threshold creation; immediate release before the first flow child; immediate release in a middle slot with absolute/hidden anchors. Quick-release tests inspect the live merged order and projected marker geometry at the commit boundary, verify the committed structural index/order, and verify terminal marker cleanup without advancing fake timers.

Exact commands/results (same approved isolated worktree):

- `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts __tests__/interactions/handlers/CreationHandler.test.ts -t 'ordinary frame|quick release'`
  - RED: 8 failed, 131 skipped. Ordinary frames lost targeting; quick release published no slot and appended.
  - First fix: 6 passed, 2 failed, 131 skipped; unified target selection passed, incoming placement exposed the no-op intent/index-channel issues above.
  - After recording the incoming structural intent: 7 passed, 1 failed, 131 skipped; middle-slot commit still disagreed because the reparent projection ignored reorder-only indices.
  - GREEN after publishing the reparent index: 8 passed, 131 skipped.
- `pnpm exec prettier --write packages/renderer/src/render-core/chrome/AutoLayoutInsertionPreview.ts packages/renderer/src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction.ts packages/renderer/src/interactions/handlers/CreationHandler.ts packages/renderer/__tests__/interactions/NodeDragInteraction.test.ts packages/renderer/__tests__/interactions/handlers/CreationHandler.test.ts` — exit 0.
- `pnpm --filter=@repo/renderer exec vitest run __tests__/interactions/NodeDragInteraction.test.ts __tests__/interactions/NodeDragInteraction.axisLock.test.ts __tests__/interactions/autoLayoutInsertion.test.ts __tests__/interactions/handlers/CreationHandler.test.ts __tests__/interactions/handlers/CreationHandler.click.test.ts __tests__/render-core/chrome/ChromeProducer.test.ts __tests__/render-core/chrome/collectAutoLayoutCanvasChrome.test.ts __tests__/render-core/chrome/autoLayoutCanvasGeometry.test.ts` — **8 files, 257 tests passed**, exit 0. This final run includes the strengthened quick-release marker geometry/live-order assertions.
- `pnpm --filter=@repo/renderer check-types` — exit 0.
- `pnpm --filter=@repo/renderer lint` — exit 0.
- `git diff --check` — exit 0.

Both Important findings are addressed. Minor warning-noise feedback remains deferred as directed. No full renderer suite or manual browser/native smoke test was run.
