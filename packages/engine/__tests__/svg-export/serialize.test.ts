import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import type { Fill } from '@repo/paint';

const redFill: Fill = { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true };

describe('serializeNodeToSvg — geometry', () => {
  it('serializes a rect with a solid fill (root drawn upright at origin)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(rect);

    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<rect');
    expect(svg).toContain('width="100"');
    expect(svg).toContain('height="50"');
    expect(svg).toContain('fill="#ff0000"');
    // root transform stripped → viewBox is the node box at the origin
    expect(svg).toContain('viewBox="0 0 100 50"');
    expect(report.lossy).toHaveLength(0);
  });

  it('serializes an ellipse node to <ellipse>', () => {
    const graph = createStandaloneSceneGraph();
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 60, height: 40, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(ellipse);

    const { svg } = serializeNodeToSvg(graph, ellipse.id);
    expect(svg).toContain('<ellipse');
    expect(svg).toContain('cx="30"');
    expect(svg).toContain('rx="30"');
    expect(svg).toContain('ry="20"');
  });

  it('serializes a path node with an evenodd fill-rule to <path d>', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      fills: { fills: [redFill] },
      path: {
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
              { x: 50, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
              { x: 25, y: 50, handleIn: null, handleOut: null, vertexType: 'straight' },
            ],
          },
        ],
      },
    });
    graph.addNode(path);

    const { svg } = serializeNodeToSvg(graph, path.id);
    expect(svg).toContain('<path');
    expect(svg).toContain('d="M 0 0 L 50 0 L 25 50 Z"');
    expect(svg).toContain('fill-rule="evenodd"');
  });

  it('emits a uniform corner radius as rect rx/ry', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      fills: { fills: [redFill] },
      cornerRadius: { cornerRadius: 8 },
    });
    graph.addNode(rect);
    const { svg } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('rx="8"');
    expect(svg).toContain('ry="8"');
  });
});

describe('serializeNodeToSvg — hierarchy & transforms', () => {
  it('nests a rotated child under a frame with a group transform', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 30, y: 40, width: 80, height: 40, rotation: 45 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id);
    expect(svg).toContain('<g transform="translate(30 40) rotate(45 40 20)">');
  });

  it('skips an invisible node', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    const hidden = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      appearance: { visible: false },
      fills: { fills: [redFill] },
    });
    graph.addNode(hidden, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id);
    expect(svg).not.toContain('#ff0000');
  });

  it('emits a clipPath for a clip-content frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 90, rotation: 0 },
      children: { clipContent: true },
    });
    graph.addNode(frame);
    const { svg } = serializeNodeToSvg(graph, frame.id);
    expect(svg).toContain('<clipPath id="clip0">');
    expect(svg).toContain('clip-path="url(#clip0)"');
  });

  it('contentsOnly:false expands the viewBox to the subtree union bounds', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    // a child overflowing the frame to the right/bottom
    const child = createNode('rect', {
      transform: { x: 80, y: 80, width: 60, height: 60, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id, { contentsOnly: false });
    // union spans 0..140 on both axes
    expect(svg).toContain('viewBox="0 0 140 140"');
  });
});

describe('serializeNodeToSvg — missing root', () => {
  it('returns an empty svg for an unknown id', () => {
    const graph = createStandaloneSceneGraph();
    const { svg } = serializeNodeToSvg(graph, 'nope');
    expect(svg).toContain('viewBox="0 0 0 0"');
  });
});
