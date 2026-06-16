import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { resolveLayoutTargetFrame } from '@/features/editor/core/ai-layouts/resolveLayoutTargetFrame';

function add(graph: SceneGraph, type: 'frame' | 'rect', id: string, parentId: string | null): string {
  const node = createNode(type);
  node.id = id;
  graph.addNode(node, parentId);
  return id;
}

describe('resolveLayoutTargetFrame', () => {
  it('descends a single-wrapper chain to the first frame with ≥2 children (real-import case)', () => {
    const g = createStandaloneSceneGraph();
    add(g, 'frame', 'root', null);
    add(g, 'frame', 'w1', 'root'); // single wrapper
    add(g, 'frame', 'content', 'w1'); // single wrapper
    add(g, 'rect', 'a', 'content'); // content branches here
    add(g, 'rect', 'b', 'content');
    expect(resolveLayoutTargetFrame(g, 'root')).toBe('content');
  });

  it('is a no-op when the selected frame already has ≥2 children', () => {
    const g = createStandaloneSceneGraph();
    add(g, 'frame', 'p', null);
    add(g, 'rect', 'a', 'p');
    add(g, 'rect', 'b', 'p');
    expect(resolveLayoutTargetFrame(g, 'p')).toBe('p');
  });

  it('stops at the wrapper when its lone child is a leaf (cannot hold children)', () => {
    const g = createStandaloneSceneGraph();
    add(g, 'frame', 'p', null);
    add(g, 'rect', 'only', 'p'); // a single leaf — nothing deeper to find
    expect(resolveLayoutTargetFrame(g, 'p')).toBe('p');
  });

  it('stops when the lone child is an empty container', () => {
    const g = createStandaloneSceneGraph();
    add(g, 'frame', 'p', null);
    add(g, 'frame', 'emptyChild', 'p'); // a frame, but with no children of its own
    expect(resolveLayoutTargetFrame(g, 'p')).toBe('p');
  });

  it('returns the frame unchanged when it has no children', () => {
    const g = createStandaloneSceneGraph();
    add(g, 'frame', 'p', null);
    expect(resolveLayoutTargetFrame(g, 'p')).toBe('p');
  });
});
