import { describe, it, expect } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { collectFocusDimChrome } from '../../../src/render-core/chrome/collectFocusDimChrome';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

function scene() {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 40, y: 60, width: 300, height: 200, rotation: 0 },
  });
  const turned = createTestNode('frame', {
    transform: { x: 500, y: 60, width: 300, height: 200, rotation: 30 },
  });
  graph.addNode(frame, null);
  graph.addNode(turned, null);
  return {
    frameId: frame.id,
    turnedId: turned.id,
    inputs: {
      focusFrameId: null as string | null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    },
  };
}

describe('collectFocusDimChrome', () => {
  it('returns null when nothing is focused', () => {
    const { inputs } = scene();
    expect(collectFocusDimChrome({ ...inputs, focusFrameId: null })).toBeNull();
  });

  it('returns null when the focused frame no longer exists', () => {
    const { inputs } = scene();
    expect(
      collectFocusDimChrome({ ...inputs, focusFrameId: 'gone' }),
    ).toBeNull();
  });

  it("carries the frame's world box and FOCUS_DIM_ALPHA", () => {
    const { inputs, frameId } = scene();
    expect(collectFocusDimChrome({ ...inputs, focusFrameId: frameId })).toEqual(
      {
        frameId,
        dim: { x: 40, y: 60, w: 300, h: 200, rotation: 0, skew: 0, alpha: 0.55 },
      },
    );
  });

  it('converts a turned frame to radians', () => {
    const { inputs, turnedId } = scene();
    const out = collectFocusDimChrome({ ...inputs, focusFrameId: turnedId })!;
    expect(out.dim.rotation).toBeCloseTo(Math.PI / 6, 6);
  });
});
