import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { TRANSFORM_SKEW } from '../../src/scene/keys';

/**
 * `skew` has to survive the Yjs boundary, not just the in-memory shadow.
 *
 * Both the writers (`writeTransform`, `writeTransformPartial`) and the reader
 * (`assignComponent`) enumerate transform fields BY NAME, and no exhaustiveness
 * guard covers fields — `writeComponentPartial`'s `_exhaustive` check only
 * covers component keys. A field omitted from any of those three lists is
 * dropped in complete silence, with every type check and test still green.
 * These cases are what makes that gap loud.
 */

const ORIGIN = Symbol('transform-skew-test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

function rectWith(skew?: number) {
  return createNode('rect', {
    transform: {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      ...(skew === undefined ? {} : { skew }),
    },
  });
}

/** Reopen the persisted state in a second document, the way a collaborator or
 *  a reload would — no shadow from the writing session can mask a lost field. */
function reopen(ydoc: Y.Doc): SceneGraph {
  const clone = new Y.Doc();
  Y.applyUpdate(clone, Y.encodeStateAsUpdate(ydoc));
  return new SceneGraph(clone, clone.getMap<Y.Map<unknown>>('nodes'), ORIGIN);
}

describe('transform skew — Yjs round-trip', () => {
  it('persists skew written at node creation', () => {
    const { graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(graph.getNode(node.id)?.components.transform.skew).toBe(30);
  });

  it('reaches the Y.Map itself, not just the shadow', () => {
    const { yNodes, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(yNodes.get(node.id)?.get(TRANSFORM_SKEW)).toBe(30);
  });

  it('survives a reopen of the persisted document', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(30);
  });

  it('persists skew written through a component partial update', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith();
    graph.addNode(node);

    graph.updateComponent(node.id, 'transform', { skew: 12 });

    expect(graph.getNode(node.id)?.components.transform.skew).toBe(12);
    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(12);
  });

  it('keeps skew when an unrelated transform field is updated', () => {
    const { graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    graph.updateComponent(node.id, 'transform', { x: 40 });

    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 40,
      skew: 30,
    });
  });

  it('does not round skew the way it rounds position and size', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30.5);
    graph.addNode(node);

    // A rect's x/y/width/height are pixel-snapped on write; skew is an angle,
    // so the same policy must leave it alone.
    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(30.5);
  });

  it('omits the default from the read-back POJO, so unsheared nodes are unchanged', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith();
    graph.addNode(node);

    const read = reopen(ydoc).getNode(node.id)?.components.transform;
    expect(read).not.toHaveProperty('skew');
    expect(read).toEqual({ x: 0, y: 0, width: 100, height: 100, rotation: 0 });
  });
});
