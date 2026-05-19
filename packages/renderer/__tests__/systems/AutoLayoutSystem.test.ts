import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import { AutoLayoutSystem } from '../../src/systems/AutoLayoutSystem';

describe('AutoLayoutSystem — slice children', () => {
  it('does not relocate slice nodes inside an auto-layout frame', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });

    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    g.addNode(rect, frame.id);
    const slice = createNode('slice', { transform: { x: 123, y: 456, width: 30, height: 30 } });
    g.addNode(slice, frame.id);

    // Minimal EngineContext stub — only what AutoLayoutSystem touches.
    // Use the graph itself as the source of truth, and route updates back through it.
    const context = {
      state: {
        getGraph: () => g,
        updateComponent: (id: string, key: never, partial: never) =>
          g.updateComponent(id, key, partial),
      },
    } as never;

    const system = new AutoLayoutSystem();
    system.init(context);
    system.update();

    const sliceAfter = g.getNode(slice.id);
    expect(sliceAfter?.components.transform.x).toBe(123);
    expect(sliceAfter?.components.transform.y).toBe(456);
  });
});
