/**
 * Which gesture a handler says it is performing, for input→paint latency.
 *
 * An unclassified sample lands nowhere, so a handler that never answers makes
 * the whole metric silent — the failure mode this pins. And the answer is asked
 * per EVENT rather than per handler, because one handler performs more than one
 * gesture: a press that picks a node is a selection, and the movement after it
 * is a drag.
 */
import { describe, expect, it } from 'vitest';
import { CreationHandler } from '../../src/interactions/handlers/CreationHandler';
import { NavigationHandler } from '../../src/interactions/handlers/NavigationHandler';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { INPUT_GESTURES } from '../../src/render-core/latency';

describe('latencyGesture', () => {
  it('classifies every camera input as camera', () => {
    expect(new NavigationHandler().latencyGesture()).toBe('camera');
  });

  it('classifies a selection handler that is not dragging as selection', () => {
    // Fresh, so no interaction is active — the state a press arrives in.
    expect(new SelectionHandler().latencyGesture()).toBe('selection');
  });

  it('classifies direct shape creation as creation', () => {
    expect(new CreationHandler().latencyGesture()).toBe('creation');
  });

  it('only ever answers with a gesture the readout has a bucket for', () => {
    // A name outside the vocabulary would be summarised into nothing at all,
    // which reads exactly like a gesture nobody performed.
    for (const handler of [
      new NavigationHandler(),
      new SelectionHandler(),
      new CreationHandler(),
    ]) {
      expect(INPUT_GESTURES).toContain(handler.latencyGesture());
    }
  });
});
