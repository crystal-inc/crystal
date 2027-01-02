import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';
import { LocalScene } from '../../src/scene/LocalScene';
import type { LocalSceneChange } from '../../src/scene/LocalSceneView';

const RED = [{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }];
const BLUE = [{ type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } }];

/** Which components a preview change can have altered, told with the change. */
describe('LocalScene: what a change touched', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>;
  let scene: LocalScene;
  let changes: LocalSceneChange[];
  const [a, b] = [createNode('rect'), createNode('rect')];
  const touched = () =>
    changes.map((change) =>
      Object.fromEntries(
        change.affectedIds.map((id) => [
          id === a.id ? 'a' : id === b.id ? 'b' : id,
          change.touched?.has(id)
            ? [...change.touched.get(id)!].sort()
            : 'whole',
        ]),
      ),
    );

  beforeEach(() => {
    graph = createStandaloneSceneGraph();
    graph.addNode(a);
    graph.addNode(b);
    scene = new LocalScene(graph);
    changes = [];
    scene.subscribe((change) => changes.push(change));
  });
  afterEach(() => graph.destroy());

  it('names the components of an override, of its release and of its owner’s', () => {
    const own = scene.forOwner(Symbol('own'));
    own.overrideNode(a.id, { fills: { fills: RED } } as never);
    own.overrideNode(a.id, { transform: { x: 5 } });
    own.releaseOverride(a.id);
    own.overrideNode(b.id, { appearance: { opacity: 0.5 } });
    own.clear();
    expect(touched()).toEqual([
      { a: ['fills'] },
      { a: ['transform'] },
      { a: ['fills', 'transform'] },
      { b: ['appearance'] },
      { b: ['appearance'] },
    ]);
  });

  it('names only what a replaced override changed', () => {
    const own = scene.forOwner(Symbol('own'));
    own.replaceOverride(a.id, {
      fills: { fills: RED },
      transform: { x: 5 },
    } as never);
    own.replaceOverride(a.id, {
      fills: { fills: BLUE },
      transform: { x: 5 },
    } as never);
    own.replaceOverride(a.id, { fills: { fills: BLUE } } as never);
    expect(touched()).toEqual([
      { a: ['fills', 'transform'] },
      { a: ['fills'] },
      { a: ['transform'] },
    ]);
  });

  it('joins what one batch touched, each layer by itself', () => {
    const own = scene.forOwner(Symbol('own'));
    own.batch(() => {
      own.overrideNode(a.id, { fills: { fills: RED } } as never);
      own.overrideNode(a.id, { appearance: { opacity: 0.5 } });
      own.overrideNode(b.id, { fills: { fills: RED } } as never);
    });
    expect(touched()).toEqual([{ a: ['appearance', 'fills'], b: ['fills'] }]);
  });

  it('names nothing for a change that is more than an override', () => {
    const own = scene.forOwner(Symbol('own'));
    own.batch(() => {
      own.overrideNode(a.id, { fills: { fills: RED } } as never);
      own.setHidden(a.id, true);
      own.overrideNode(b.id, { fills: { fills: RED } } as never);
    });
    own.reorder(b.id, 'z');
    own.clear();
    expect(touched()).toEqual([
      { a: 'whole', b: ['fills'] },
      { b: 'whole' },
      { a: 'whole', b: 'whole' },
    ]);
  });

  it('names nothing for a layer that exists only in the preview', () => {
    const own = scene.forOwner(Symbol('own'));
    const ghost = createNode('rect');
    own.addGhost(ghost, null);
    own.overrideNode(ghost.id, { fills: { fills: RED } } as never);
    expect(changes.map((change) => change.touched)).toEqual([
      undefined,
      undefined,
    ]);
  });
});
