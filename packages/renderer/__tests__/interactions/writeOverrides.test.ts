import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { NodeComponentOverride } from '../../src/core/PresenceProvider';
import { writeOverridesToGraph, writeDocStateOverrides } from '../../src/interactions/writeOverrides';
import type { CanvasStateProvider } from '../../src/types';
import { solidFill, WHITE, BLACK } from '@repo/paint';
import type { RGBA } from '@repo/paint';

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };
const GREEN: RGBA = { r: 0, g: 1, b: 0, a: 1 };

describe('writeOverridesToGraph', () => {
  it('writes a scalar component override (appearance) to the committed graph', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } }),
      id: 'r1',
    });

    const overrides = new Map<string, NodeComponentOverride>([
      ['r1', { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } }],
    ]);
    writeOverridesToGraph(graph, overrides);

    expect(graph.getNode('r1')?.components.appearance.opacity).toBe(0.5);
  });

  it('removes an empty value-sources component instead of persisting an empty shell', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        valueSources: { sources: { 'transform:width': { source: '100' } } },
      }),
      id: 'r1',
    });

    writeOverridesToGraph(graph, new Map([
      ['r1', { valueSources: { sources: {} } }],
    ]));

    expect(graph.getNode('r1')?.components.valueSources).toBeUndefined();
  });

  it('writes a fills collection override per-item when lengths match', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100 },
        fills: { fills: [solidFill(WHITE), solidFill(BLACK)] },
      }),
      id: 'r1',
    });

    const overrides = new Map<string, NodeComponentOverride>([
      ['r1', { fills: { fills: [solidFill(RED), solidFill(GREEN)] } }],
    ]);
    writeOverridesToGraph(graph, overrides);

    const fills = graph.getNode('r1')?.components.fills?.fills ?? [];
    expect(fills).toHaveLength(2);
    expect(fills[0]?.paint).toMatchObject({ type: 'solid', color: RED });
    expect(fills[1]?.paint).toMatchObject({ type: 'solid', color: GREEN });
  });

  it('rebuilds a fills collection (clear + reinsert) when the length diverges', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100 },
        fills: { fills: [solidFill(WHITE), solidFill(BLACK)] },
      }),
      id: 'r1',
    });

    const overrides = new Map<string, NodeComponentOverride>([
      ['r1', { fills: { fills: [solidFill(RED)] } }],
    ]);
    writeOverridesToGraph(graph, overrides);

    const fills = graph.getNode('r1')?.components.fills?.fills ?? [];
    expect(fills).toHaveLength(1);
    expect(fills[0]?.paint).toMatchObject({ type: 'solid', color: RED });
  });

  it('converts a WORLD transform override to LOCAL for a nested node (subtracts parent world offset)', () => {
    const graph = createStandaloneSceneGraph();
    // Parent frame at world (100, 50).
    graph.addNode({
      ...createNode('frame', { transform: { x: 100, y: 50, width: 400, height: 400 } }),
      id: 'frame',
    });
    // Child under the frame, committed local (10, 10).
    graph.addNode(
      { ...createNode('rect', { transform: { x: 10, y: 10, width: 80, height: 80 } }), id: 'child' },
      'frame',
    );

    // Override world x/y = (300, 200). Expected local = world − parentOffset.
    const overrides = new Map<string, NodeComponentOverride>([
      ['child', { transform: { x: 300, y: 200, width: 80, height: 80, rotation: 0 } }],
    ]);
    writeOverridesToGraph(graph, overrides);

    const t = graph.getNode('child')?.components.transform;
    expect(t?.x).toBe(200); // 300 − 100
    expect(t?.y).toBe(150); // 200 − 50
    expect(t?.width).toBe(80);
    expect(t?.height).toBe(80);
    expect(t?.rotation).toBe(0);
  });

  it('writes a WORLD transform verbatim for a top-level node (world == local)', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } }),
      id: 'r1',
    });

    const overrides = new Map<string, NodeComponentOverride>([
      ['r1', { transform: { x: 300, y: 200, width: 100, height: 100, rotation: 15 } }],
    ]);
    writeOverridesToGraph(graph, overrides);

    const t = graph.getNode('r1')?.components.transform;
    expect(t?.x).toBe(300);
    expect(t?.y).toBe(200);
    expect(t?.rotation).toBe(15);
  });

  it('ignores overrides for ids missing from the graph', () => {
    const graph = createStandaloneSceneGraph();
    const overrides = new Map<string, NodeComponentOverride>([
      ['ghost', { appearance: { opacity: 0.2, visible: true, locked: false, blendMode: 'normal' } }],
    ]);
    expect(() => writeOverridesToGraph(graph, overrides)).not.toThrow();
  });
});

describe('writeDocStateOverrides', () => {
  const makeState = () => {
    const setCanvasBackground = vi.fn();
    const state = { setCanvasBackground } as Pick<CanvasStateProvider, 'setCanvasBackground'>;
    return { state, setCanvasBackground };
  };

  it('writes the canvas-background slot to state.setCanvasBackground', () => {
    const { state, setCanvasBackground } = makeState();
    const bg = { pattern: 'dots' as const, color: '#123456' };
    writeDocStateOverrides(state, new Map([['gesture/canvasBackground', bg]]));
    expect(setCanvasBackground).toHaveBeenCalledTimes(1);
    expect(setCanvasBackground).toHaveBeenCalledWith(bg);
  });

  it('does nothing when no canvas-background slot is present', () => {
    const { state, setCanvasBackground } = makeState();
    writeDocStateOverrides(state, new Map());
    expect(setCanvasBackground).not.toHaveBeenCalled();
  });

  it('skips a malformed canvas-background value (missing color / bad pattern)', () => {
    const { state, setCanvasBackground } = makeState();
    writeDocStateOverrides(state, new Map([['gesture/canvasBackground', { pattern: 'dots' }]]));
    writeDocStateOverrides(state, new Map([['gesture/canvasBackground', { pattern: 'nope', color: '#fff' }]]));
    writeDocStateOverrides(state, new Map([['gesture/canvasBackground', null]]));
    expect(setCanvasBackground).not.toHaveBeenCalled();
  });
});
