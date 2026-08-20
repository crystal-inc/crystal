/**
 * `liveGestureCandidates` — the stand-in index for the nodes the real one is
 * WRONG about while a gesture holds them somewhere else.
 *
 * It is asked in the terms the spatial index is asked in: a rect goes in, the
 * ids near it come out. What is measured here is that "near" means near where
 * they are DRAWN, and that the subtree a container carries is included.
 */
import { describe, it, expect } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import { liveGestureCandidates } from '../../../src/rendering/helpers/liveGestureCandidates';
import { presenceSceneGraph } from '../../../src/rendering/helpers/presenceSceneGraph';
import { dragPresence } from '../../_gesturePresence';
import { frameWithChild } from './_drawnSceneFixture';

/** A drag that carries the frame — and its child — to 300, 40. */
function draggedFrame() {
  const graph = frameWithChild();
  const presence = dragPresence(graph, 'f', 300, 40);
  const live = presenceSceneGraph(graph, new WorldTransformCache(), presence);
  return { live, presence };
}

describe('liveGestureCandidates', () => {
  it('is absent with nothing in flight, so an idle canvas takes no branch', () => {
    expect(liveGestureCandidates(frameWithChild(), null)).toBeUndefined();
  });

  it('names the overridden node AND the subtree it carries, where they are drawn', () => {
    const { live, presence } = draggedFrame();
    const search = liveGestureCandidates(live, presence)!;

    // The child is drawn over 350..450 × 90..190; the frame over 300..500 × 40..240.
    expect(new Set(search({ x: 400, y: 140, width: 1, height: 1 }))).toEqual(
      new Set(['f', 'c']),
    );
    // Inside the frame but clear of the child.
    expect(search({ x: 320, y: 60, width: 1, height: 1 })).toEqual(['f']);
  });

  it('says nothing about the place they were committed', () => {
    const { live, presence } = draggedFrame();
    const search = liveGestureCandidates(live, presence)!;

    expect(search({ x: 100, y: 100, width: 1, height: 1 })).toEqual([]);
  });

  it('skips an id the graph no longer knows about', () => {
    const graph = frameWithChild();
    const gone = dragPresence(graph, 'f', 1, 1);
    expect(
      liveGestureCandidates(graph, {
        ...gone,
        nodeIds: ['vanished'],
        overrides: new Map([['vanished', [...gone.overrides.values()][0]!]]),
      }),
    ).toBeUndefined();
  });
});
