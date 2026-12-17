import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  PROTOTYPE_PLAYER_OWNER,
  PROTOTYPE_STAGE_ID,
  PrototypeStagePresenter,
} from '@/features/editor/core/prototype/prototypeStagePresenter';

function page() {
  const graph = createStandaloneSceneGraph();
  const add = (id: string, x: number, parentId: string | null = null) =>
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { x, y: 0, width: 400, height: 800, rotation: 0 },
        }),
        id,
      },
      parentId,
    );
  add('home', 0);
  add('detail', 1000);
  add('menu', 2000);
  add('button', 10, 'home');
  const localScene = new LocalScene(graph);
  const presenter = new PrototypeStagePresenter(localScene, graph);
  return { graph, localScene, presenter };
}

const stage = { x: 0, y: 0, width: 400, height: 800 };

describe('PrototypeStagePresenter', () => {
  it('shows only the played layers, inside one clipping stage, without writing the document', () => {
    const { graph, localScene, presenter } = page();
    const before = graph.getNode('detail');
    presenter.present({
      stage,
      layers: [{ kind: 'node', id: 'detail', x: 0, y: 0, opacity: 1 }],
    });

    expect(localScene.getEffectiveChildIds(null)).toEqual([PROTOTYPE_STAGE_ID]);
    expect(localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID)).toEqual([
      'detail',
    ]);
    const shown = localScene.getEffectiveNode('detail')!;
    expect(shown.components.transform).toMatchObject({ x: 0, y: 0 });
    const stageNode = localScene.getEffectiveNode(PROTOTYPE_STAGE_ID)!;
    expect(stageNode.components.children?.clipContent).toBe(true);
    // Descendants of a shown screen come with it.
    expect(localScene.getEffectiveChildIds('home')).toEqual([]);
    expect(graph.getNode('detail')).toBe(before);
    expect(graph.getRootIds()).toEqual(['home', 'detail', 'menu']);
  });

  it('stacks an overlay over a scrim over the screen, and multiplies opacity', () => {
    const { localScene, presenter } = page();
    presenter.present({
      stage,
      layers: [
        { kind: 'node', id: 'home', x: 0, y: 0, opacity: 1 },
        { kind: 'scrim', key: 'scrim-1', opacity: 0.5 },
        { kind: 'node', id: 'menu', x: 0, y: 600, opacity: 0.5 },
      ],
    });
    const children = localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID);
    expect(children[0]).toBe('home');
    expect(children[2]).toBe('menu');
    const scrim = localScene.getEffectiveNode(children[1]!)!;
    expect(scrim.components.appearance.opacity).toBe(0.5);
    expect(scrim.components.transform).toMatchObject({
      width: 400,
      height: 800,
    });
    expect(
      localScene.getEffectiveNode('menu')!.components.appearance.opacity,
    ).toBe(0.5);
    expect(localScene.getEffectiveNode('menu')!.components.transform.y).toBe(
      600,
    );
  });

  it('writes nothing for an unchanged frame, and only what moved for the next', () => {
    const { localScene, presenter } = page();
    const frame = {
      stage,
      layers: [{ kind: 'node' as const, id: 'home', x: 0, y: 0, opacity: 1 }],
    };
    presenter.present(frame);
    const changes = vi.fn();
    localScene.subscribe(changes);
    presenter.present(frame);
    expect(changes).not.toHaveBeenCalled();
    presenter.present({
      stage,
      layers: [{ kind: 'node', id: 'home', x: 50, y: 0, opacity: 1 }],
    });
    expect(changes).toHaveBeenCalledTimes(1);
    expect(localScene.getEffectiveNode('home')!.components.transform.x).toBe(
      50,
    );
  });

  it('puts a screen that is no longer played back where it was, hidden', () => {
    const { localScene, presenter } = page();
    presenter.present({
      stage,
      layers: [
        { kind: 'node', id: 'home', x: 0, y: 0, opacity: 1 },
        { kind: 'scrim', key: 'scrim-1', opacity: 1 },
        { kind: 'node', id: 'menu', x: 0, y: 0, opacity: 1 },
      ],
    });
    presenter.present({
      stage,
      layers: [{ kind: 'node', id: 'home', x: 0, y: 0, opacity: 1 }],
    });
    expect(localScene.getEffectiveChildIds(PROTOTYPE_STAGE_ID)).toEqual([
      'home',
    ]);
    expect(localScene.getEffectiveNode('menu')).toBeUndefined();
  });

  it('hides a root added to the page while playing', () => {
    const { graph, localScene, presenter } = page();
    const frame = {
      stage,
      layers: [{ kind: 'node' as const, id: 'home', x: 0, y: 0, opacity: 1 }],
    };
    presenter.present(frame);
    graph.addNode({ ...createTestNode('rect'), id: 'late' });
    presenter.present(frame);
    expect(localScene.getEffectiveChildIds(null)).toEqual([PROTOTYPE_STAGE_ID]);
  });

  it('dispose leaves the canvas exactly the document', () => {
    const { graph, localScene, presenter } = page();
    presenter.present({
      stage: { ...stage, x: 300 },
      layers: [{ kind: 'node', id: 'detail', x: 0, y: 0, opacity: 0.5 }],
    });
    presenter.dispose();
    expect(localScene.isEmpty()).toBe(true);
    expect(localScene.getEffectiveChildIds(null)).toEqual(graph.getRootIds());
    expect(localScene.getEffectiveNode('detail')).toBe(graph.getNode('detail'));
    // The owner can be acquired again by the next play.
    expect(() => localScene.forOwner(PROTOTYPE_PLAYER_OWNER)).not.toThrow();
  });
});
