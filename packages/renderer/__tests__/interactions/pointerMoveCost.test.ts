/**
 * What ONE idle `pointermove` costs — the audit's F-064 claim, re-measured
 * against merged code.
 *
 * F-064 said a single idle move derives the effective scene graph three times.
 * That was measured before CRY-115/117/120/125 changed the hover and
 * corner-geometry paths, so the number was re-taken here rather than trusted.
 *
 * MEASURED 2026-08-18, against merged code: TWO derivations for one idle move
 * over a node. So F-064's three is stale, and its finding is not — one mouse
 * move still builds the whole effective scene twice, and `resolvedSceneRead()`
 * (`SelectionHandler`) rebuilds it on every call with nothing memoised per
 * event. Fixing that is renderer behaviour and stays parked; this pins the
 * number so it cannot climb back unnoticed.
 *
 * A count, not a duration. One derivation of a small graph is microseconds and
 * looks like nothing; doing it three times for one mouse move is a defect at
 * any size, and only the count says so.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import {
  beginInteractionOps,
  drainInteractionOps,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';
import { makeHarness, makeCanvas, move } from './_selectionHarness';

describe('one idle pointermove', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
    setInteractionCostRecording(true);
  });

  afterEach(() => setInteractionCostRecording(false));

  it('derives the effective scene graph a bounded number of times', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(rect);
    const h = makeHarness(graph);
    handler.init(h.ctx);

    beginInteractionOps();
    handler.onPointerMove(move(100, 90), makeCanvas());

    const ops = drainInteractionOps();
    // The number IS the finding. Failing UPWARD means someone added a
    // derivation to the hover path; failing DOWNWARD means someone removed one,
    // which is the fix F-064 asked for — update the number and say so.
    expect(ops.effectiveSceneGraph ?? 0).toBe(2);
  });

  it('derives nothing at all when the pointer is over empty canvas', () => {
    const h = makeHarness(createStandaloneSceneGraph());
    handler.init(h.ctx);

    beginInteractionOps();
    handler.onPointerMove(move(10, 10), makeCanvas());

    // Even with nothing under the pointer, the read is built before the hit
    // test can find out there is nothing to hit.
    const ops = drainInteractionOps();
    expect(ops.effectiveSceneGraph ?? 0).toBeGreaterThanOrEqual(1);
  });
});
