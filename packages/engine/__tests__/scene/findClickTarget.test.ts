import { describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { findClickTarget, resolveClickTarget } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

describe('findClickTarget — step-by-step drill navigation', () => {
  it('does not scan a large selection to resolve a top-level hit', () => {
    const graph = createStandaloneSceneGraph();
    const selected = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const id = `root-${i}`;
      graph.addNode({ ...createNode('rect'), id });
      selected.add(id);
    }
    const read = vi.spyOn(graph, 'getNode');
    expect(findClickTarget(graph, 'root-50', selected)).toBe('root-50');
    expect(read.mock.calls.length).toBeLessThan(5);
    read.mockRestore();
  });

  it('resolves a root rect and frame body before and after the frame gains children', () => {
    const graph = createStandaloneSceneGraph();
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const rect = createNode('rect', { transform: box });
    const frame = createNode('frame', { transform: box });
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
    graph.addNode(frame);
    expect(findClickTarget(graph, frame.id, new Set())).toBe(frame.id);
    graph.addNode(createNode('rect', { transform: box }), frame.id);
    expect(findClickTarget(graph, frame.id, new Set())).toBeNull();

    const auto = createTestNode('frame', {
      children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    graph.addNode(auto);
    graph.addNode(createNode('rect'), auto.id);
    expect(findClickTarget(graph, auto.id, new Set())).toBe(auto.id);
  });

  it('selects a section by its body while its content stays directly reachable', () => {
    const graph = createStandaloneSceneGraph();
    const sec = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const loose = createNode('rect');
    const frame = createNode('frame');
    const rect = createNode('rect');
    graph.addNode(sec);
    expect(findClickTarget(graph, sec.id, new Set())).toBe(sec.id);
    graph.addNode(loose, sec.id);
    graph.addNode(frame, sec.id);
    graph.addNode(rect, frame.id);
    expect(findClickTarget(graph, sec.id, new Set())).toBe(sec.id);
    expect(findClickTarget(graph, loose.id, new Set())).toBe(loose.id);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
    // Selecting the section does not close its content behind it.
    expect(findClickTarget(graph, loose.id, new Set([sec.id]))).toBe(loose.id);
    expect(findClickTarget(graph, rect.id, new Set([sec.id]))).toBe(rect.id);
  });

  it('resolves one nested frame step at a time as its authored children change', () => {
    const graph = createStandaloneSceneGraph();
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const root = createNode('frame', { transform: box });
    const nested = createNode('frame', { transform: box });
    const child = createNode('rect', { transform: box });
    graph.addNode(root);
    graph.addNode(nested, root.id);
    expect(findClickTarget(graph, nested.id, new Set())).toBe(nested.id);

    graph.addNode(child, nested.id);
    expect(findClickTarget(graph, child.id, new Set())).toBe(nested.id);
    expect(findClickTarget(graph, child.id, new Set([nested.id]))).toBe(
      nested.id,
    );
    expect(findClickTarget(graph, nested.id, new Set([child.id]))).toBe(
      nested.id,
    );

    const deeper = createNode('frame', { transform: box });
    const leaf = createNode('rect', { transform: box });
    graph.addNode(deeper, nested.id);
    graph.addNode(leaf, deeper.id);
    expect(findClickTarget(graph, leaf.id, new Set([nested.id]))).toBe(
      nested.id,
    );

    const auto = createNode('frame', {
      transform: box,
      children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    const autoChild = createNode('rect', { transform: box });
    graph.addNode(auto, root.id);
    graph.addNode(autoChild, auto.id);
    expect(findClickTarget(graph, autoChild.id, new Set([auto.id]))).toBe(
      auto.id,
    );
  });

  it('section nested in section: the inner body selects the inner section', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const inner = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    expect(findClickTarget(graph, inner.id, new Set([outer.id]))).toBe(
      inner.id,
    );
    expect(findClickTarget(graph, inner.id, new Set())).toBe(inner.id);
    const child = createNode('rect');
    graph.addNode(child, inner.id);
    expect(findClickTarget(graph, inner.id, new Set([outer.id]))).toBe(
      inner.id,
    );
    expect(findClickTarget(graph, inner.id, new Set())).toBe(inner.id);
    expect(findClickTarget(graph, child.id, new Set([outer.id]))).toBe(
      child.id,
    );
  });

  it('keeps root section content reachable when a different branch is selected', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section');
    const frame = createNode('frame');
    const child = createNode('rect');
    const elsewhere = createNode('rect');
    graph.addNode(section);
    graph.addNode(frame, section.id);
    graph.addNode(child, frame.id);
    graph.addNode(elsewhere);
    expect(findClickTarget(graph, child.id, new Set([elsewhere.id]))).toBe(
      child.id,
    );
    expect(findClickTarget(graph, section.id, new Set([elsewhere.id]))).toBe(
      section.id,
    );
  });
});

describe('findClickTarget — a group is an atomic selection unit', () => {
  it('keeps a root group closed when unselected and selected', () => {
    const graph = createStandaloneSceneGraph();
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const group = createNode('group', { transform: box });
    const child = createNode('rect', { transform: box });
    graph.addNode(group);
    graph.addNode(child, group.id);
    expect(findClickTarget(graph, child.id, new Set())).toBe(group.id);
    expect(findClickTarget(graph, child.id, new Set([group.id]))).toBe(
      group.id,
    );
  });

  it('nested groups keep their selected boundary until explicit entry', () => {
    // Group G1 > Group G2 > Rect leaf.
    const graph = createStandaloneSceneGraph();
    const g1 = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const g2 = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const leaf = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(g1);
    graph.addNode(g2, g1.id);
    graph.addNode(leaf, g2.id);

    // Nothing selected → outermost group.
    expect(findClickTarget(graph, leaf.id, new Set())).toBe(g1.id);
    // Selecting G1 alone keeps its contents closed.
    expect(findClickTarget(graph, leaf.id, new Set([g1.id]))).toBe(g1.id);
    // Selecting G2 alone keeps the leaf closed.
    expect(findClickTarget(graph, leaf.id, new Set([g2.id]))).toBe(g2.id);
  });

  it('a group INSIDE a top-level frame: clicking the leaf selects the group (frame is click-into)', () => {
    // Frame F (top-level, click-into) > Group G > Rect leaf. F is auto-open, so
    // its direct child G is reachable — but G is the selection unit, so a click
    // on G's descendant resolves to G.
    const graph = createStandaloneSceneGraph();
    const f = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const g = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const leaf = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(f);
    graph.addNode(g, f.id);
    graph.addNode(leaf, g.id);
    expect(findClickTarget(graph, leaf.id, new Set())).toBe(g.id);
  });
});

describe('findClickTarget — a container holding the selection is entered', () => {
  it('reaches the entered frame and its children while drilling other branches one step', () => {
    const graph = createStandaloneSceneGraph();
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const a = createNode('frame', { transform: box });
    const b = createNode('frame', { transform: box });
    const c = createNode('rect', { transform: box });
    const c2 = createNode('rect', { transform: box });
    const b2 = createNode('frame', { transform: box });
    const x = createNode('rect', { transform: box });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    graph.addNode(c2, b.id);
    graph.addNode(b2, a.id);
    graph.addNode(x, b2.id);

    const selected = new Set([c.id]);
    expect(findClickTarget(graph, c.id, selected)).toBe(c.id);
    expect(findClickTarget(graph, c2.id, selected)).toBe(c2.id);
    expect(findClickTarget(graph, b.id, selected)).toBe(b.id);
    expect(findClickTarget(graph, x.id, selected)).toBe(b2.id);

    const other = createNode('frame');
    const otherChild = createNode('rect');
    graph.addNode(other);
    graph.addNode(otherChild, other.id);
    expect(findClickTarget(graph, otherChild.id, selected)).toBe(otherChild.id);
    expect(findClickTarget(graph, otherChild.id, new Set())).toBe(
      otherChild.id,
    );
  });

  it('opens a group once something inside it is selected', () => {
    const graph = createStandaloneSceneGraph();
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const group = createNode('group', { transform: box });
    const first = createNode('rect', { transform: box });
    const second = createNode('rect', { transform: box });
    graph.addNode(group);
    graph.addNode(first, group.id);
    graph.addNode(second, group.id);
    expect(findClickTarget(graph, second.id, new Set([first.id]))).toBe(
      second.id,
    );
  });
});

it('opens ordinary and Auto Layout root frames through 0, 1, or 3 Sections', () => {
  const graph = createStandaloneSceneGraph();
  const elsewhere = createNode('frame');
  const other = createNode('rect');
  const otherSection = createNode('section');
  graph.addNode(elsewhere);
  graph.addNode(other, elsewhere.id);
  graph.addNode(otherSection);

  for (const sectionCount of [0, 1, 3]) {
    let parentId: string | null = null;
    const sections: string[] = [];
    for (let index = 0; index < sectionCount; index++) {
      const section = createNode('section');
      graph.addNode(section, parentId);
      parentId = section.id;
      sections.push(section.id);
    }

    const normal = createNode('frame');
    const auto = createTestNode('frame', {
      children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    for (const root of [normal, auto]) {
      const nested = createNode('frame');
      const child = createNode('frame');
      graph.addNode(root, parentId);
      graph.addNode(nested, root.id);
      graph.addNode(child, nested.id);
      const scenario = `${root.id} under ${sectionCount} Sections`;

      // Ordinary pointing opens selectable direct children, but double-click
      // entry still points to the one child beyond the closed nested scope.
      for (const selected of [
        new Set<string>(),
        new Set([root.id]),
        new Set([elsewhere.id]),
        new Set([other.id]),
        new Set([elsewhere.id, other.id]),
        ...sections.map((id) => new Set([id])),
      ]) {
        expect(resolveClickTarget(graph, child.id, selected), scenario).toEqual(
          {
            target: nested.id,
            childEntry: child.id,
          },
        );
        expect(findClickTarget(graph, nested.id, selected), scenario).toBe(
          nested.id,
        );
      }
      expect(
        resolveClickTarget(graph, child.id, new Set([nested.id])),
        scenario,
      ).toEqual({
        target: nested.id,
        childEntry: child.id,
      });
      expect(
        findClickTarget(graph, child.id, new Set([child.id])),
        scenario,
      ).toBe(child.id);
      if (sections.length > 0) {
        expect(
          findClickTarget(graph, child.id, new Set([otherSection.id])),
          scenario,
        ).toBe(nested.id);
      }
    }
  }
});

it.each([false, true])(
  'keeps component variant contents behind their own entry boundary (Auto Layout: %s)',
  (autoLayout) => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        ...(autoLayout
          ? {
              children: {
                clipContent: false,
                flexLayout: { ...DEFAULT_FLEX_LAYOUT },
              },
            }
          : {}),
      }),
      id: 'variant',
    };
    const child = createNode('rect');
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(child, variant.id);
    for (const selected of [new Set<string>(), new Set([variant.id])])
      expect(findClickTarget(graph, child.id, selected)).toBe(variant.id);
  },
);
