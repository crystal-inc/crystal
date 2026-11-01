import { describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { findClickTarget, resolveClickTarget } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

describe('findClickTarget — step-by-step drill navigation', () => {
  it('returns the rect itself when clicking a top-level rect', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
  });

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

  it('returns the frame itself when clicking an empty top-level frame body', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    expect(findClickTarget(graph, frame.id, new Set())).toBe(frame.id);
  });

  it('returns null when clicking the body of a top-level frame with children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      frame.id,
    );
    expect(findClickTarget(graph, frame.id, new Set())).toBeNull();
  });

  it('returns a top-level Auto Layout frame when clicking its body despite children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT },
      },
    });
    graph.addNode(frame);
    graph.addNode(createNode('rect'), frame.id);

    expect(findClickTarget(graph, frame.id, new Set())).toBe(frame.id);
  });

  it('selects a section by its body', () => {
    const graph = createStandaloneSceneGraph();
    const sec = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(sec);
    expect(findClickTarget(graph, sec.id, new Set())).toBe(sec.id);
  });

  it('selects a section by its body while its content stays directly reachable', () => {
    const graph = createStandaloneSceneGraph();
    const sec = createNode('section');
    const loose = createNode('rect');
    const frame = createNode('frame');
    const rect = createNode('rect');
    graph.addNode(sec);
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

  it('returns the nested frame body when nothing is selected (top-level open)', () => {
    // Frame A > Frame B (no rect under cursor). Hit = Frame B.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(a);
    graph.addNode(b, a.id);
    expect(findClickTarget(graph, b.id, new Set())).toBe(b.id);
  });

  it('drills one level: clicking rect inside nested frame selects the frame, not the rect', () => {
    // Frame A > Frame B > Rect C. Hit = C. Nothing selected.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, c.id, new Set())).toBe(b.id);
  });

  // Root-frame parity must not open nested scopes, including nested Auto Layout.
  it.each([false, true])(
    'keeps a selected nested frame closed on an ordinary click (Auto Layout: %s)',
    (autoLayout) => {
      // Frame A > Frame B > Rect C. Selecting B does not enter its children.
      const graph = createStandaloneSceneGraph();
      const a = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const b = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        ...(autoLayout
          ? {
              children: {
                clipContent: false,
                flexLayout: { ...DEFAULT_FLEX_LAYOUT },
              },
            }
          : {}),
      });
      const c = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(a);
      graph.addNode(b, a.id);
      graph.addNode(c, b.id);
      expect(findClickTarget(graph, c.id, new Set([b.id]))).toBe(b.id);
    },
  );

  it('keeps deeper descendants behind the selected container', () => {
    // Frame A > Frame B > Frame D > Rect E. selectedIds = {B}. Hit = E.
    // B stays selected; a double-click may enter D, never skip to E.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const d = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const e = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(d, b.id);
    graph.addNode(e, d.id);
    expect(findClickTarget(graph, e.id, new Set([b.id]))).toBe(b.id);
  });

  it('hovers nested-frame body even when grandparent is selected', () => {
    // After selecting C, hovering B body should still resolve to B (you can
    // navigate up by clicking the parent area).
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, b.id, new Set([c.id]))).toBe(b.id);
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

  it('non-frame top-level node (top-level rect) is body-selectable', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
  });
});

describe('findClickTarget — a group is an atomic selection unit', () => {
  it('clicking a group child selects the group (not the child) when nothing is selected', () => {
    // Group G (top-level) > Rect C. Hit = C → G (the group is a unit; it is
    // NOT auto-open just because it sits at the root, unlike frame/section).
    const graph = createStandaloneSceneGraph();
    const g = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(g);
    graph.addNode(c, g.id);
    expect(findClickTarget(graph, c.id, new Set())).toBe(g.id);
  });

  it('selecting a group does not enter its child', () => {
    const graph = createStandaloneSceneGraph();
    const g = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(g);
    graph.addNode(c, g.id);
    expect(findClickTarget(graph, c.id, new Set([g.id]))).toBe(g.id);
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
  // Frame A > Frame B > {Rect C, Rect C2}; Frame A > Frame B2 > Rect X. C is selected.
  function nested() {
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
    return { graph, a, b, c, c2, b2, x, selected: new Set([c.id]) };
  }

  it('reaches direct children of another root frame', () => {
    const { graph, c, selected } = nested();
    const other = createNode('frame');
    const otherChild = createNode('rect');
    graph.addNode(other);
    graph.addNode(otherChild, other.id);
    expect(findClickTarget(graph, otherChild.id, selected)).toBe(otherChild.id);
    expect(findClickTarget(graph, otherChild.id, new Set())).toBe(
      otherChild.id,
    );
    expect(findClickTarget(graph, c.id, selected)).toBe(c.id);
  });

  it('keeps the selected element under the pointer instead of climbing to its frame', () => {
    const { graph, c, selected } = nested();
    expect(findClickTarget(graph, c.id, selected)).toBe(c.id);
  });

  it('reaches a sibling of the selected element directly', () => {
    const { graph, c2, selected } = nested();
    expect(findClickTarget(graph, c2.id, selected)).toBe(c2.id);
  });

  it('still reaches the frame itself where nothing else is under the pointer', () => {
    const { graph, b, selected } = nested();
    expect(findClickTarget(graph, b.id, selected)).toBe(b.id);
  });

  it('drills a branch that does not hold the selection one level at a time', () => {
    const { graph, x, b2, selected } = nested();
    expect(findClickTarget(graph, x.id, selected)).toBe(b2.id);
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

describe('root frames use logical selection scopes', () => {
  function nested(sectionCount: number, autoLayout = false) {
    const graph = createStandaloneSceneGraph();
    let parentId: string | null = null;
    for (let i = 0; i < sectionCount; i++) {
      const section = createNode('section');
      graph.addNode(section, parentId);
      parentId = section.id;
    }
    const a = autoLayout
      ? createTestNode('frame', {
          children: {
            clipContent: false,
            flexLayout: { ...DEFAULT_FLEX_LAYOUT },
          },
        })
      : createNode('frame');
    const b = createNode('frame');
    const c = createNode('frame');
    graph.addNode(a, parentId);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    return { graph, a, b, c };
  }

  // IMPORTANT: selected root frames expose direct children equally with and
  // without Auto Layout. Keep the expected targets shared; do not weaken this
  // product contract to fit the implementation. Changing it requires an explicit
  // product decision. Nested scopes below the root must remain closed.
  it.each(
    [0, 1, 3].flatMap((sections) => [
      { sections, layout: 'ordinary', autoLayout: false },
      { sections, layout: 'Auto Layout', autoLayout: true },
    ]),
  )(
    'keeps direct children reachable on $layout roots under $sections Sections without opening nested scopes',
    ({ sections, autoLayout }) => {
      const { graph, a, b, c } = nested(sections, autoLayout);
      const elsewhere = createNode('frame');
      const other = createNode('rect');
      graph.addNode(elsewhere);
      graph.addNode(other, elsewhere.id);
      for (const selected of [
        new Set<string>(),
        new Set([a.id]),
        new Set([elsewhere.id]),
        new Set([other.id]),
        new Set([elsewhere.id, other.id]),
      ]) {
        expect(resolveClickTarget(graph, c.id, selected)).toEqual({
          target: b.id,
          childEntry: c.id,
        });
        expect(findClickTarget(graph, b.id, selected)).toBe(b.id);
      }
      expect(resolveClickTarget(graph, c.id, new Set([b.id]))).toEqual({
        target: b.id,
        childEntry: c.id,
      });
      expect(findClickTarget(graph, c.id, new Set([c.id]))).toBe(c.id);
    },
  );

  it.each(
    [1, 3].flatMap((sections) => [
      { sections, autoLayout: false },
      { sections, autoLayout: true },
    ]),
  )(
    'keeps B reachable when its organizational Section is selected ($sections wrappers, Auto Layout: $autoLayout)',
    ({ sections, autoLayout }) => {
      const { graph, a, b, c } = nested(sections, autoLayout);
      let sectionId = graph.getNode(a.id)?.parentId;
      while (sectionId) {
        expect(resolveClickTarget(graph, c.id, new Set([sectionId]))).toEqual({
          target: b.id,
          childEntry: c.id,
        });
        expect(findClickTarget(graph, b.id, new Set([sectionId]))).toBe(b.id);
        sectionId = graph.getNode(sectionId)?.parentId;
      }
      const elsewhere = createNode('section');
      graph.addNode(elsewhere);
      expect(findClickTarget(graph, c.id, new Set([elsewhere.id]))).toBe(b.id);
    },
  );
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
