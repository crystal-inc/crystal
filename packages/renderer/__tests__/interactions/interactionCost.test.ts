/**
 * Per-event interaction cost.
 *
 * The claim the renderer audit made about this path was a COUNT — that one idle
 * `pointermove` derives the effective scene graph three times. So the thing
 * under test is that the counters are per event and drain per event: a counter
 * that accumulated across events would report three derivations for three
 * events that did one each, which is the opposite finding.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  beginInteractionOps,
  drainInteractionEventCosts,
  drainInteractionOps,
  isInteractionCostRecording,
  noteInteractionOp,
  recordInteractionEventCost,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';

afterEach(() => setInteractionCostRecording(false));

describe('interaction cost counters', () => {
  it('counts only the current routing scope and restores an outer scope after nested routing', () => {
    setInteractionCostRecording(true);
    noteInteractionOp('effectiveSceneGraph');
    beginInteractionOps();
    noteInteractionOp('hitTestGrab');
    beginInteractionOps();
    noteInteractionOp('resolveSceneTarget');
    expect(drainInteractionOps()).toEqual({ resolveSceneTarget: 1 });
    noteInteractionOp('hitTestGrab');
    expect(drainInteractionOps()).toEqual({ hitTestGrab: 2 });
    noteInteractionOp('effectiveSceneGraph');
    beginInteractionOps();
    expect(drainInteractionOps()).toEqual({});
  });

  it('counts nothing until asked', () => {
    noteInteractionOp('effectiveSceneGraph');

    expect(isInteractionCostRecording()).toBe(false);
    expect(drainInteractionOps()).toEqual({});
  });

  it('counts each operation while recording', () => {
    setInteractionCostRecording(true);
    beginInteractionOps();

    noteInteractionOp('effectiveSceneGraph');
    noteInteractionOp('effectiveSceneGraph');
    noteInteractionOp('hitTestGrab');

    expect(drainInteractionOps()).toEqual({
      effectiveSceneGraph: 2,
      hitTestGrab: 1,
    });
  });

  it('drains, so one event never inherits the previous event’s count', () => {
    setInteractionCostRecording(true);
    beginInteractionOps();
    noteInteractionOp('resolveSceneTarget');
    drainInteractionOps();
    beginInteractionOps();

    noteInteractionOp('resolveSceneTarget');

    // 1, not 2 — otherwise a drag would report a rising count that is really
    // just the sum of every move before it.
    expect(drainInteractionOps()).toEqual({ resolveSceneTarget: 1 });
  });

  it('omits an operation that did not run rather than reporting a zero', () => {
    setInteractionCostRecording(true);
    beginInteractionOps();
    noteInteractionOp('hitTestGrab');

    expect(drainInteractionOps()).not.toHaveProperty('effectiveSceneGraph');
  });

  it('keeps recorded events until drained, then forgets them', () => {
    setInteractionCostRecording(true);
    recordInteractionEventCost({
      type: 'pointermove',
      handler: 'selection',
      routeMs: 1.5,
      ops: { effectiveSceneGraph: 3 },
    });

    const drained = drainInteractionEventCosts();
    expect(drained).toHaveLength(1);
    expect(drained[0]!.ops.effectiveSceneGraph).toBe(3);
    expect(drainInteractionEventCosts()).toHaveLength(0);
  });

  it('records no event while off', () => {
    recordInteractionEventCost({
      type: 'pointermove',
      handler: null,
      routeMs: 9,
      ops: {},
    });

    expect(drainInteractionEventCosts()).toHaveLength(0);
  });

  it('drops the buffer when recording stops, so reopening starts clean', () => {
    setInteractionCostRecording(true);
    recordInteractionEventCost({
      type: 'pointerdown',
      handler: null,
      routeMs: 1,
      ops: {},
    });
    setInteractionCostRecording(false);
    setInteractionCostRecording(true);

    expect(drainInteractionEventCosts()).toHaveLength(0);
  });
});
