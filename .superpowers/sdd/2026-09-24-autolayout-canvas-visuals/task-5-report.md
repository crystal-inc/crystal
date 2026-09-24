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
