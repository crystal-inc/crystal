import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import type { BaseNode, PathComponent } from '@repo/engine/nodes';
import {
  createNode,
  setPlainTextOnYFragment,
  applyMarkToYFragment,
} from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import { renderNodesToSVG, subPathsToD } from '@repo/engine/io';
import type { Fill, Stroke, Effect, Paint } from '@repo/paint';

function solidFill(color = { r: 1, g: 0, b: 0, a: 1 }): Fill {
  return { paint: { type: 'solid', color }, opacity: 1, visible: true };
}

function solidStroke(color = { r: 0, g: 0, b: 0, a: 1 }, width = 2): Stroke {
  return { paint: { type: 'solid', color }, width, opacity: 1, visible: true, position: 'center' };
}

function add(graph: SceneGraph, node: BaseNode, parentId: string | null = null): string {
  graph.addNode(node, parentId);
  return node.id;
}

describe('renderNodesToSVG', () => {
  it('returns empty string when no ids resolve', () => {
    const graph = createStandaloneSceneGraph();
    expect(renderNodesToSVG(graph, ['nope'])).toBe('');
  });

  it('rect with fill + stroke', () => {
    const graph = createStandaloneSceneGraph();
    const id = add(
      graph,
      createNode('rect', {
        transform: { x: 10, y: 20, width: 100, height: 50 },
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
        strokes: { strokes: [solidStroke({ r: 0, g: 0, b: 0, a: 1 }, 4)] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="10 20 100 50"');
    expect(svg).toContain('width="100"');
    expect(svg).toContain('<rect');
    expect(svg).toContain('x="10"');
    expect(svg).toContain('y="20"');
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('stroke="#000000"');
    expect(svg).toContain('stroke-width="4"');
    expect(svg).toMatchSnapshot();
  });

  it('rounded rect emits rx/ry', () => {
    const graph = createStandaloneSceneGraph();
    const id = add(
      graph,
      createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40 },
        fills: { fills: [solidFill({ r: 0, g: 0, b: 1, a: 1 })] },
        cornerRadius: { cornerRadius: 8 },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('rx="8"');
    expect(svg).toContain('ry="8"');
    expect(svg).toMatchSnapshot();
  });

  it('ellipse', () => {
    const graph = createStandaloneSceneGraph();
    const id = add(
      graph,
      createNode('ellipse', {
        transform: { x: 0, y: 0, width: 80, height: 40 },
        fills: { fills: [solidFill({ r: 0, g: 1, b: 0, a: 1 })] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('<ellipse');
    expect(svg).toContain('cx="40"');
    expect(svg).toContain('cy="20"');
    expect(svg).toContain('rx="40"');
    expect(svg).toContain('ry="20"');
    expect(svg).toMatchSnapshot();
  });

  it('path with bezier handles', () => {
    const graph = createStandaloneSceneGraph();
    const path: PathComponent = {
      fillRule: 'nonzero',
      subPaths: [
        {
          closed: true,
          vertices: [
            { x: 0, y: 0, handleIn: null, handleOut: { x: 10, y: 0 }, vertexType: 'disconnected' },
            { x: 20, y: 20, handleIn: { x: 0, y: -10 }, handleOut: null, vertexType: 'disconnected' },
          ],
        },
      ],
    };
    const id = add(
      graph,
      createNode('path', {
        transform: { x: 5, y: 5, width: 20, height: 20 },
        path,
        fills: { fills: [solidFill({ r: 0, g: 0, b: 0, a: 1 })] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('<path');
    // Vertices offset into world space (x+5, y+5). The forward segment has
    // handles on both ends → C; the closing segment (v1→v0) has neither handle
    // → straight L; closed → Z.
    expect(svg).toContain('d="M 5 5 C 15 5 25 15 25 25 L 5 5 Z"');
    expect(svg).toMatchSnapshot();
  });

  it('nested frame with clip', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: { clipContent: true },
      fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 1 })] },
    });
    const frameId = add(graph, frame);
    add(
      graph,
      createNode('rect', {
        transform: { x: 10, y: 10, width: 200, height: 200 },
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
      }),
      frameId,
    );
    const svg = renderNodesToSVG(graph, [frameId]);
    expect(svg).toContain('<clipPath');
    expect(svg).toContain('clip-path="url(#');
    // The child rect (world 10,10) sits inside the clipped group.
    expect(svg).toContain('x="10"');
    expect(svg).toMatchSnapshot();
  });

  it('gradient fill emits a linearGradient def', () => {
    const graph = createStandaloneSceneGraph();
    const gradient: Paint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [
        { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    const id = add(
      graph,
      createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50 },
        fills: { fills: [{ paint: gradient, opacity: 1, visible: true }] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('<defs>');
    expect(svg).toContain('<linearGradient');
    expect(svg).toContain('<stop offset="0" stop-color="#ff0000"');
    expect(svg).toContain('<stop offset="1" stop-color="#0000ff"');
    expect(svg).toMatch(/fill="url\(#grad-\d+\)"/);
    expect(svg).toMatchSnapshot();
  });

  it('angular gradient falls back to first stop solid', () => {
    const graph = createStandaloneSceneGraph();
    const gradient: Paint = {
      type: 'angular-gradient',
      angle: 0,
      center: { x: 0.5, y: 0.5 },
      stops: [
        { position: 0, color: { r: 0, g: 1, b: 0, a: 1 } },
        { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    const id = add(
      graph,
      createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50 },
        fills: { fills: [{ paint: gradient, opacity: 1, visible: true }] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).not.toContain('<linearGradient');
    expect(svg).toContain('fill="#00ff00"');
  });

  it('rotated node uses transform rotate', () => {
    const graph = createStandaloneSceneGraph();
    const id = add(
      graph,
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
        fills: { fills: [solidFill({ r: 0, g: 0, b: 0, a: 1 })] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('transform="rotate(45 50 50)"');
    expect(svg).toMatchSnapshot();
  });

  it('text emits minimal <text> with font-size from first mark', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40 } });
    const fragment = node.components.text!.doc as Y.XmlFragment;
    setPlainTextOnYFragment(fragment, 'Hello & <world>');
    applyMarkToYFragment(fragment, 'fontSize', 24);
    const id = add(graph, node);
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('<text');
    expect(svg).toContain('font-size="24"');
    expect(svg).toContain('Hello &amp; &lt;world&gt;');
    expect(svg).toMatchSnapshot();
  });

  it('dropShadow effect emits a feDropShadow filter', () => {
    const graph = createStandaloneSceneGraph();
    const shadow: Effect = {
      type: 'dropShadow',
      visible: true,
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 2, y: 4 },
      radius: 8,
      spread: 0,
    };
    const id = add(
      graph,
      createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50 },
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
        effects: { effects: [shadow] },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('<feDropShadow');
    expect(svg).toContain('dx="2"');
    expect(svg).toContain('dy="4"');
    expect(svg).toMatch(/filter="url\(#shadow-\d+\)"/);
  });

  it('image node renders a placeholder rect', () => {
    const graph = createStandaloneSceneGraph();
    const id = add(
      graph,
      createNode('image', {
        transform: { x: 0, y: 0, width: 60, height: 60 },
        image: { src: 'whatever', fit: 'fill' },
      }),
    );
    const svg = renderNodesToSVG(graph, [id]);
    expect(svg).toContain('fill="#cccccc"');
  });
});

describe('subPathsToD', () => {
  it('straight closed triangle', () => {
    expect(
      subPathsToD([
        {
          closed: true,
          vertices: [
            { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
            { x: 10, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
            { x: 5, y: 10, handleIn: null, handleOut: null, vertexType: 'straight' },
          ],
        },
      ]),
    ).toBe('M 0 0 L 10 0 L 5 10 L 0 0 Z');
  });

  it('open polyline', () => {
    expect(
      subPathsToD([
        {
          closed: false,
          vertices: [
            { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
            { x: 10, y: 10, handleIn: null, handleOut: null, vertexType: 'straight' },
          ],
        },
      ]),
    ).toBe('M 0 0 L 10 10');
  });
});
