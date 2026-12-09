import { expect, it } from 'vitest';
import { createAgentSceneAnimation } from '@/features/agent/ui/scene-presentation/AgentSceneAnimation';

it('expands the landing and new section together while keeping existing hero visible', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [
        { nodeId: 'landing', ancestorIds: [], fromHeight: 240, toHeight: 560 },
        {
          nodeId: 'section',
          ancestorIds: ['landing'],
          fromHeight: 0,
          toHeight: 320,
        },
      ],
      inserted: [
        {
          nodeId: 'new-content',
          ancestorIds: ['section', 'landing'],
          revealStep: 0,
        },
      ],
    },
    0,
  );
  const initial = animation.sample(0);
  expect(initial.find((item) => item.nodeId === 'landing')!.clip).toBeCloseTo(
    240 / 560,
  );
  expect(initial.find((item) => item.nodeId === 'section')!.clip).toBe(0);
  expect(initial.find((item) => item.nodeId === 'new-content')!.opacity).toBe(
    0,
  );
  expect(initial.some((item) => item.nodeId === 'hero')).toBe(false);
  const middle = animation.sample(150);
  expect(
    middle.find((item) => item.nodeId === 'landing')!.clip,
  ).toBeGreaterThan(240 / 560);
  expect(middle.find((item) => item.nodeId === 'landing')!.clip).toBeLessThan(
    1,
  );
  expect(
    middle.find((item) => item.nodeId === 'section')!.clip,
  ).toBeGreaterThan(0);
  expect(middle.find((item) => item.nodeId === 'new-content')!.opacity).toBe(0);
  expect(animation.contentReadyAt(['new-content'], 0)).toBe(300);
  expect(animation.scanReadyAt(['landing'], 0)).toBe(450);
  expect(
    animation.sample(375).find((item) => item.nodeId === 'new-content')!
      .opacity,
  ).toBeGreaterThan(0);
  expect(animation.sample(450)).toEqual([]);
});

it('retargets growth from the displayed height without jumping or hiding existing nodes', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [
        { nodeId: 'frame', ancestorIds: [], fromHeight: 100, toHeight: 200 },
      ],
      inserted: [],
    },
    0,
  );
  const displayed = animation.sample(150)[0]!.clip * 200;
  animation.accept(
    {
      frames: [
        { nodeId: 'frame', ancestorIds: [], fromHeight: 200, toHeight: 300 },
      ],
      inserted: [],
    },
    150,
  );
  expect(animation.sample(150)[0]!.clip * 300).toBeCloseTo(displayed);
  expect(animation.sample(300)[0]!.clip * 300).toBeGreaterThan(displayed);
  animation.clear();
  expect(animation.sample(300)).toEqual([]);
});

it('holds only newly inserted content when another call arrives during growth', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [
        { nodeId: 'frame', ancestorIds: [], fromHeight: 100, toHeight: 300 },
      ],
      inserted: [],
    },
    0,
  );
  animation.accept(
    {
      frames: [],
      inserted: [
        { nodeId: 'new-child', ancestorIds: ['frame'], revealStep: 0 },
      ],
    },
    100,
  );
  expect(animation.contentReadyAt(['new-child'], 100)).toBe(300);
  expect(
    animation.sample(100).find((item) => item.nodeId === 'new-child')!.opacity,
  ).toBe(0);
  expect(animation.sample(450)).toEqual([]);
});

it('retires an active expansion when a later canonical edit shrinks the frame', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [
        { nodeId: 'frame', ancestorIds: [], fromHeight: 100, toHeight: 300 },
      ],
      inserted: [{ nodeId: 'child', ancestorIds: ['frame'], revealStep: 0 }],
    },
    0,
  );
  animation.accept({ frames: [], inserted: [], cancelled: ['frame'] }, 100);
  expect(animation.sample(100)).toEqual([]);
});

it('reveals a generic batch of three blocks 2s apart even without frame growth', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [],
      inserted: ['a', 'b', 'c'].map((nodeId, revealStep) => ({
        nodeId,
        revealStep,
        ancestorIds: ['root'],
      })),
    },
    0,
  );
  const opacity = (id: string, now: number) =>
    animation.sample(now).find((item) => item.nodeId === id)?.opacity ?? 1;
  expect(opacity('b', 250)).toBe(0);
  expect(opacity('a', 250)).toBe(1);
  expect(opacity('b', 2075)).toBeGreaterThan(0);
  expect(opacity('c', 2075)).toBe(0);
  expect(animation.scanReadyAt(['root'], 2075)).toBe(4150);
  expect(animation.sample(4150)).toEqual([]);
});

it('shows insertions assigned to one presentation step together', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [],
      inserted: ['a', 'b'].map((nodeId) => ({
        nodeId,
        ancestorIds: ['root'],
        revealStep: 0,
      })),
    },
    0,
  );
  expect(animation.sample(0)).toEqual([]);
});

it('starts the stagger after background growth and appends later calls without restarting earlier blocks', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [
        { nodeId: 'root', ancestorIds: [], fromHeight: 100, toHeight: 300 },
      ],
      inserted: ['a', 'b', 'c'].map((nodeId, revealStep) => ({
        nodeId,
        revealStep,
        ancestorIds: ['root'],
      })),
    },
    0,
  );
  expect(animation.contentReadyAt(['a'], 0)).toBe(300);
  expect(animation.contentReadyAt(['b'], 0)).toBe(2300);
  expect(animation.contentReadyAt(['c'], 0)).toBe(4300);
  animation.accept(
    {
      frames: [],
      inserted: [{ nodeId: 'd', ancestorIds: ['root'], revealStep: 0 }],
    },
    100,
  );
  expect(animation.contentReadyAt(['a'], 100)).toBe(300);
  expect(animation.contentReadyAt(['d'], 100)).toBe(6300);
  animation.clear();
  expect(animation.sample(200)).toEqual([]);
});

it('compresses a large batch and releases every presentation record at the deadline', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [],
      inserted: Array.from({ length: 30 }, (_, index) => ({
        nodeId: `item-${index}`,
        revealStep: index,
        ancestorIds: ['root'],
      })),
    },
    0,
  );
  expect(animation.contentReadyAt(['item-29'], 0)).toBe(20000);
  expect(animation.sample(20150)).toEqual([]);
});

it('combines opacity with frame growth in one record and keeps hidden spacing when growth is retargeted', () => {
  const animation = createAgentSceneAnimation();
  animation.accept(
    {
      frames: [
        { nodeId: 'root', ancestorIds: [], fromHeight: 100, toHeight: 400 },
        { nodeId: 'b', ancestorIds: ['root'], fromHeight: 0, toHeight: 100 },
      ],
      inserted: ['a', 'b', 'c'].map((nodeId, revealStep) => ({
        nodeId,
        revealStep,
        ancestorIds: ['root'],
      })),
    },
    0,
  );
  expect(animation.sample(0).filter((item) => item.nodeId === 'b')).toEqual([
    { nodeId: 'b', clip: 0, opacity: 0 },
  ]);
  animation.accept(
    {
      frames: [
        { nodeId: 'root', ancestorIds: [], fromHeight: 400, toHeight: 500 },
      ],
      inserted: [],
    },
    100,
  );
  expect(animation.contentReadyAt(['a'], 100)).toBe(400);
  expect(animation.contentReadyAt(['b'], 100)).toBe(2400);
  expect(animation.contentReadyAt(['c'], 100)).toBe(4400);
  animation.sample(600);
  animation.accept(
    {
      frames: [],
      inserted: [{ nodeId: 'a', ancestorIds: ['root'], revealStep: 0 }],
    },
    600,
  );
  // A canonical update cannot reclassify existing nodes as insertions; the capture layer
  // guarantees that. This test checks that unrelated pending records keep their schedule.
  expect(animation.contentReadyAt(['b'], 600)).toBe(2400);
});

it('hands off one height track per growth, keeping nested reveals and retarget barriers on the original clock', () => {
  const animation = createAgentSceneAnimation();
  const frame = {
    nodeId: 'frame',
    ancestorIds: [],
    fromHeight: 75,
    toHeight: 100,
  };
  animation.accept(
    {
      frames: [frame],
      inserted: [{ nodeId: 'child', ancestorIds: ['frame'], revealStep: 0 }],
    },
    100,
  );
  const first = animation.sample(100, true)[0]!;
  expect(first).toEqual({
    nodeId: 'frame',
    clip: 1,
    opacity: 1,
    heightTransition: {
      generation: expect.any(Number),
      fromHeight: 75,
      toHeight: 100,
      durationMs: 300,
      elapsedMs: 0,
    },
  });
  expect(animation.nextSampleAt(125, true)).toBe(400);
  expect(animation.nextSampleAt(125, false)).toBe(125);
  const sampled = animation.sample(180)[0]!;
  animation.accept(
    { frames: [{ ...frame, fromHeight: 100, toHeight: 140 }], inserted: [] },
    180,
  );
  const [next, hidden] = animation.sample(210, true);
  expect(next!.heightTransition).toEqual({
    generation: expect.any(Number),
    previousGeneration: first.heightTransition!.generation,
    fromHeight: sampled.clip * 100,
    toHeight: 140,
    durationMs: 300,
    elapsedMs: 30,
  });
  expect(hidden).toEqual({ nodeId: 'child', clip: 1, opacity: 0 });
  expect(animation.nextSampleAt(210, true)).toBe(480);
  expect(animation.sample(480, true)).toEqual([
    { nodeId: 'child', clip: 1, opacity: 0 },
  ]);
  expect(animation.nextSampleAt(480, true)).toBe(480);
});

it('starts from canonical height after cancellation or view replacement even if the renderer coalesces the clear', () => {
  const view = createAgentSceneAnimation();
  const grow = (
    owner: typeof view,
    now: number,
    fromHeight: number,
    toHeight: number,
  ) => {
    owner.accept(
      {
        frames: [{ nodeId: 'frame', ancestorIds: [], fromHeight, toHeight }],
        inserted: [],
      },
      now,
    );
    return owner.sample(now, true)[0]!.heightTransition!;
  };
  const original = grow(view, 0, 20, 100);
  view.clear();
  const restarted = grow(view, 61, 100, 140);
  expect(restarted.fromHeight).toBe(100);
  expect(restarted.previousGeneration).toBeUndefined();
  const retarget = grow(view, 80, 140, 160);
  expect(retarget.previousGeneration).toBe(restarted.generation);
  const remounted = grow(createAgentSceneAnimation(), 81, 160, 200);
  expect(remounted.previousGeneration).toBeUndefined();
  expect(
    new Set(
      [original, restarted, retarget, remounted].map(
        (track) => track.generation,
      ),
    ).size,
  ).toBe(4);
});
