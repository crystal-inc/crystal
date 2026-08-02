import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import {
  maybeCleanupNode,
  shouldCleanupNode,
} from '../../src/operations/cleanup';
import { setPlainTextOnYFragment } from '../../src/nodes/text/plainText';

describe('shouldCleanupNode', () => {
  it('true when width <= 0', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 0, height: 50, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('true when height <= 0', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 0, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('false when dimensions are positive and no per-type cleanup rule', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(false);
  });

  it('false for a path with geometry even when height is 0 (thin stroke / 1px rule)', () => {
    const node = createNode('path', {
      transform: { x: 0, y: 0, width: 14, height: 0, rotation: 0 },
      path: {
        subPaths: [
          {
            vertices: [
              {
                x: 0,
                y: -1,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 14,
                y: 1,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
            closed: true,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    expect(shouldCleanupNode(node)).toBe(false);
  });

  it('true for a zero-dimension path with no geometry (transparent bounds vector)', () => {
    const node = createNode('path', {
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
      path: { subPaths: [], fillRule: 'nonzero' },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('true when the per-type rule returns true even though dimensions are positive', () => {
    // Factory seeds an empty PM doc by default; text.cleanup.shouldRemove
    // returns true for that case.
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('false for a ZERO-size text node whose doc has content (autoresize race)', () => {
    // The text box is DERIVED (auto-resize) and the extents measure is async —
    // right after typing, the node can still carry width = 0 for a frame. The
    // the content rule must decide ALONE for such types: a non-empty doc is
    // real content, and the exit-editing cleanup must never sweep it (the
    // type-then-Escape race found by the render-core audit's e2e pass).
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    });
    setPlainTextOnYFragment(node.components.text!.doc, 'hello rc');
    expect(shouldCleanupNode(node)).toBe(false);
  });

  it('true for a ZERO-size text node with an empty doc', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });
});

describe('maybeCleanupNode', () => {
  it('removes node and returns true when shouldCleanupNode is true', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(node);
    // Drive width to zero post-add so addNode validation (if any) doesn't
    // interfere with the setup.
    graph.updateComponent(node.id, 'transform', { width: 0 });

    expect(maybeCleanupNode(graph, node.id)).toBe(true);
    expect(graph.getNode(node.id)).toBeUndefined();
  });

  it('returns false when node is not present', () => {
    const graph = createStandaloneSceneGraph();
    expect(maybeCleanupNode(graph, 'missing')).toBe(false);
  });

  it('returns false and keeps node when shouldCleanupNode is false', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(node);
    expect(maybeCleanupNode(graph, node.id)).toBe(false);
    expect(graph.getNode(node.id)).toBeDefined();
  });

  it('keeps a zero-size container that has children, and its subtree survives', () => {
    // A degenerate-sized wrapper (e.g. a 0-height <div> the page measured to nothing)
    // that still holds real content must NOT be swept: removeNode is recursive, so
    // cleaning it would delete the whole subtree. This is the invariant an import
    // relies on — the page's root frame keeps everything dropped into it.
    const graph = createStandaloneSceneGraph();
    const wrapper = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(wrapper);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(child, wrapper.id);
    // Collapse the wrapper to zero size post-add (matches a captured 0-measured container).
    graph.updateComponent(wrapper.id, 'transform', { height: 0 });

    expect(shouldCleanupNode(graph.getNode(wrapper.id)!)).toBe(true); // would be swept on its own
    expect(maybeCleanupNode(graph, wrapper.id)).toBe(false); // …but it has children, so it's kept
    expect(graph.getNode(wrapper.id)).toBeDefined();
    expect(graph.getNode(child.id)).toBeDefined();
  });
});
