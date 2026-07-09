import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { resolveStyleTargetIds } from '../../src/scene/hierarchy';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('resolveStyleTargetIds', () => {
  it('a plain rect resolves to itself', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);

    expect(resolveStyleTargetIds(g, [rect.id])).toEqual([rect.id]);
  });

  it('a frame resolves to itself (it owns a paint box, not box-less)', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame');
    g.addNode(frame);
    const child = createNode('rect');
    g.addNode(child, frame.id);

    // Frame is a paint target — we do NOT recurse into its children.
    expect(resolveStyleTargetIds(g, [frame.id])).toEqual([frame.id]);
  });

  it('a group forwards to its direct paintable children in order', () => {
    const g = createStandaloneSceneGraph();
    const group = createNode('group');
    g.addNode(group);
    const rect = createNode('rect');
    g.addNode(rect, group.id);
    const ellipse = createNode('ellipse');
    g.addNode(ellipse, group.id);

    expect(resolveStyleTargetIds(g, [group.id])).toEqual([rect.id, ellipse.id]);
  });

  it('recurses through a nested group, stopping at the paintable leaf', () => {
    const g = createStandaloneSceneGraph();
    const outer = createNode('group');
    g.addNode(outer);
    const inner = createNode('group');
    g.addNode(inner, outer.id);
    const rect = createNode('rect');
    g.addNode(rect, inner.id);

    // Recursion passes through the box-less groups but the rect is a target.
    expect(resolveStyleTargetIds(g, [outer.id])).toEqual([rect.id]);
  });

  it('stops at a nested frame — the frame is a paint target, not recursed', () => {
    const g = createStandaloneSceneGraph();
    const group = createNode('group');
    g.addNode(group);
    const frame = createNode('frame');
    g.addNode(frame, group.id);
    const rectInFrame = createNode('rect');
    g.addNode(rectInFrame, frame.id);

    // The frame owns its own box → it is the target; we do NOT reach rectInFrame.
    expect(resolveStyleTargetIds(g, [group.id])).toEqual([frame.id]);
  });

  it('an empty group resolves to nothing', () => {
    const g = createStandaloneSceneGraph();
    const group = createNode('group');
    g.addNode(group);

    expect(resolveStyleTargetIds(g, [group.id])).toEqual([]);
  });

  it('dedups when a group and one of its children are both selected', () => {
    const g = createStandaloneSceneGraph();
    const group = createNode('group');
    g.addNode(group);
    const rect = createNode('rect');
    g.addNode(rect, group.id);
    const ellipse = createNode('ellipse');
    g.addNode(ellipse, group.id);

    // group → [rect, ellipse]; the explicit rect must not duplicate.
    expect(resolveStyleTargetIds(g, [group.id, rect.id])).toEqual([
      rect.id,
      ellipse.id,
    ]);
  });

  it('preserves selection order across mixed paintable + group ids', () => {
    const g = createStandaloneSceneGraph();
    const lead = createNode('rect');
    g.addNode(lead);
    const group = createNode('group');
    g.addNode(group);
    const inGroup = createNode('ellipse');
    g.addNode(inGroup, group.id);

    expect(resolveStyleTargetIds(g, [lead.id, group.id])).toEqual([
      lead.id,
      inGroup.id,
    ]);
  });

  it('skips ids missing from the graph', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);

    expect(resolveStyleTargetIds(g, ['ghost', rect.id])).toEqual([rect.id]);
  });

  it('returns [] for empty input', () => {
    const g = createStandaloneSceneGraph();
    expect(resolveStyleTargetIds(g, [])).toEqual([]);
  });
});
