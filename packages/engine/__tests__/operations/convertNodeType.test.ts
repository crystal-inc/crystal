import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import {
  canConvertNodeType,
  convertNodeType,
} from '../../src/operations/convertNodeType';

describe('convertNodeType', () => {
  it('converts frame → section at root and preserves components', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    });
    graph.addNode(frame);

    const ok = convertNodeType(graph, frame.id, 'section');

    expect(ok).toBe(true);
    const after = graph.getNode(frame.id)!;
    expect(after.type).toBe('section');
    expect(after.components.transform).toEqual(frame.components.transform);
    expect(after.components.fills).toMatchObject(frame.components.fills!);
  });

  it('converts section → frame and preserves components', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(section);

    const ok = convertNodeType(graph, section.id, 'frame');

    expect(ok).toBe(true);
    const after = graph.getNode(section.id)!;
    expect(after.type).toBe('frame');
    expect(after.components.fills).toMatchObject(section.components.fills!);
    expect(after.components.strokes).toMatchObject(section.components.strokes!);
  });

  it('rejects frame → section when nested inside a non-section frame', () => {
    const graph = createStandaloneSceneGraph();
    const outerFrame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    const innerFrame = createNode('frame', {
      transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outerFrame);
    graph.addNode(innerFrame, outerFrame.id);

    expect(canConvertNodeType(graph, innerFrame.id, 'section')).toBe(false);
    expect(convertNodeType(graph, innerFrame.id, 'section')).toBe(false);
    expect(graph.getNode(innerFrame.id)!.type).toBe('frame'); // unchanged
  });

  it('allows frame → section when nested inside a section', () => {
    const graph = createStandaloneSceneGraph();
    const outerSection = createNode('section', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    const innerFrame = createNode('frame', {
      transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outerSection);
    graph.addNode(innerFrame, outerSection.id);

    expect(convertNodeType(graph, innerFrame.id, 'section')).toBe(true);
    expect(graph.getNode(innerFrame.id)!.type).toBe('section');
  });

  it('returns false when newType equals current type (no-op)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);

    expect(canConvertNodeType(graph, frame.id, 'frame')).toBe(false);
    expect(convertNodeType(graph, frame.id, 'frame')).toBe(false);
  });

  it('returns false for unknown node id', () => {
    const graph = createStandaloneSceneGraph();
    expect(canConvertNodeType(graph, 'missing', 'section')).toBe(false);
    expect(convertNodeType(graph, 'missing', 'section')).toBe(false);
  });
});
