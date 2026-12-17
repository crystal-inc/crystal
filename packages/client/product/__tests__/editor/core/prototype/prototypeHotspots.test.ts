import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { effectiveSceneGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import {
  measurePrototypeHotspots,
  prototypeHotspotIds,
  sameHotspots,
} from '@/features/editor/core/prototype/prototypeHotspots';
import {
  clickPrototype,
  startPrototype,
} from '@/features/editor/core/prototype/prototypePlayer';
import { PrototypeStagePresenter } from '@/features/editor/core/prototype/prototypeStagePresenter';
import { composePrototypeStage } from '@/features/editor/core/prototype/prototypeStage';
import {
  ValueScene,
  afterDelay,
  click,
  interactions,
  navigateTo,
  openOverlay,
} from './_prototypeScene';

describe('prototypeHotspotIds', () => {
  const scene = () =>
    new ValueScene()
      .add('home')
      .add('card', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('detail'))),
      })
      .add('inside', {
        type: 'rect',
        parentId: 'card',
        prototype: interactions(click(navigateTo('home'))),
      })
      .add('timer', {
        parentId: 'home',
        prototype: interactions(afterDelay(100, navigateTo('detail'))),
      })
      .add('hidden', {
        type: 'rect',
        parentId: 'home',
        prototype: interactions(click(navigateTo('detail'))),
        components: {
          appearance: {
            opacity: 1,
            visible: false,
            locked: false,
            blendMode: 'normal',
          },
        },
      })
      .add('opens', {
        type: 'rect',
        parentId: 'home',
        prototype: interactions(click(openOverlay('sheet'))),
      })
      .add('detail')
      .add('sheet')
      .add('close', {
        type: 'rect',
        parentId: 'sheet',
        prototype: interactions(click({ kind: 'close-overlay' })),
      });

  it('lists the visible click targets of the screen, outermost first', () => {
    const s = scene();
    // The card answers for what is inside it; an after-delay is no target,
    // and an invisible layer cannot be clicked.
    expect(prototypeHotspotIds(startPrototype(s, 'home', 0)!, s)).toEqual([
      'card',
      'opens',
    ]);
  });

  it('lists only the top overlay while one covers the screen', () => {
    const s = scene();
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'opens', 1);
    expect(prototypeHotspotIds(state, s)).toEqual(['close']);
  });
});

describe('measurePrototypeHotspots', () => {
  it('measures where a hotspot is DRAWN: on the stage, turned with its node', () => {
    const graph = createStandaloneSceneGraph();
    const add = (
      id: string,
      parentId: string | null,
      transform: { x: number; y: number; width: number; height: number },
      rotation = 0,
    ) =>
      graph.addNode(
        {
          ...createTestNode(parentId ? 'rect' : 'frame', {
            transform: { ...transform, rotation },
          }),
          id,
          name: id,
        },
        parentId ?? undefined,
      );
    add('home', null, { x: 0, y: 0, width: 400, height: 800 });
    add('detail', null, { x: 2000, y: 500, width: 400, height: 800 });
    add('button', 'detail', { x: 10, y: 20, width: 100, height: 40 }, 90);
    const scene = new ValueScene()
      .add('home', { width: 400, height: 800 })
      .add('detail', { x: 2000, y: 500, width: 400, height: 800 })
      .add('button', {
        type: 'rect',
        parentId: 'detail',
        prototype: interactions(click(navigateTo('home'))),
      })
      .add('toDetail', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('detail'))),
      });
    const localScene = new LocalScene(graph);
    const presenter = new PrototypeStagePresenter(localScene, scene);
    const state = clickPrototype(
      startPrototype(scene, 'home', 0)!,
      scene,
      'toDetail',
      0,
    );
    presenter.present(composePrototypeStage(state, scene, 0)!);

    const [hotspot] = measurePrototypeHotspots(
      prototypeHotspotIds(state, scene),
      effectiveSceneGraph(graph, localScene),
    );
    // Detail is drawn on the stage at the flow start (0, 0), not at
    // (2000, 500) where it sits on the page; the button is turned 90°.
    const xs = hotspot!.corners.map((corner) => corner.x);
    const ys = hotspot!.corners.map((corner) => corner.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(40);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(100);
    expect(Math.min(...xs)).toBeLessThan(400);
    expect(Math.min(...ys)).toBeLessThan(800);
    presenter.dispose();
  });

  it('skips ids it cannot measure', () => {
    const graph = createStandaloneSceneGraph();
    expect(measurePrototypeHotspots(['gone'], graph)).toEqual([]);
  });
});

describe('sameHotspots', () => {
  const at = (x: number) => ({
    nodeId: 'a',
    corners: [
      { x, y: 0 },
      { x: x + 1, y: 0 },
      { x: x + 1, y: 1 },
      { x, y: 1 },
    ] as const,
  });
  it('compares by node and drawn corners', () => {
    expect(sameHotspots([at(0)], [at(0)])).toBe(true);
    expect(sameHotspots([at(0)], [at(1)])).toBe(false);
    expect(sameHotspots([at(0)], [])).toBe(false);
  });
});
