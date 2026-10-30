/**
 * One pointerdown over a scene with no Auto Layout candidate must not derive
 * Auto Layout geometry. Its spacing gesture has a dedicated arbitration path;
 * offering the same gesture again through the generic control loop used to
 * build two whole-scene projections before discovering it was irrelevant.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import {
  beginInteractionOps,
  drainInteractionOps,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';
import { down, makeCanvas, makeHarness } from './_selectionHarness';

describe('one empty-canvas pointerdown', () => {
  afterEach(() => setInteractionCostRecording(false));

  it('skips Auto Layout projection when no candidate can own the press', () => {
    const harness = makeHarness(createStandaloneSceneGraph());
    const handler = new SelectionHandler();
    handler.init(harness.ctx);

    setInteractionCostRecording(true);
    beginInteractionOps();
    handler.onPointerDown(down(700, 500), makeCanvas());
    const ops = drainInteractionOps();

    expect(ops.effectiveSceneGraph ?? 0).toBeLessThanOrEqual(1);
    expect(ops.hitTestGrab).toBe(1);
    expect(harness.selection.selectedIds.size).toBe(0);
    handler.destroy();
  });
});
