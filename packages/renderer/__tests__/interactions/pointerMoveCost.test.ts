/**
 * Guard the scene-projection budget for one idle pointermove.
 *
 * The original audit measured two effective-scene derivations over a node and
 * one over empty canvas. Idle reads now reuse the committed graph when the
 * LocalScene is empty, so fewer derivations are valid. Retain those ceilings
 * and assert the hit-test and hover result so skipped work cannot hide a
 * skipped pointer event.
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

  it('keeps scene derivations within budget while hovering a node', () => {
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
    expect(ops.effectiveSceneGraph ?? 0).toBeLessThanOrEqual(2);
    expect(ops.hitTestGrab).toBe(1);
    expect(h.selection.hoveredId).toBe(rect.id);
  });

  it('keeps scene derivations within budget over empty canvas', () => {
    const h = makeHarness(createStandaloneSceneGraph());
    handler.init(h.ctx);

    beginInteractionOps();
    handler.onPointerMove(move(10, 10), makeCanvas());

    const ops = drainInteractionOps();
    expect(ops.effectiveSceneGraph ?? 0).toBeLessThanOrEqual(1);
    expect(ops.hitTestGrab).toBe(1);
    expect(h.selection.hoveredId).toBeNull();
  });
});
