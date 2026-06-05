import { beforeAll, describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { Atom, AltLayoutOption } from '@repo/ai/experiments/alt-layouts';
import { loadYogaOnce, type Yoga } from '@/features/editor/core/ai-layouts/resolveFlexTree';
import {
  resolveOptions,
  memberFrameLocalBox,
} from '@/features/editor/core/ai-layouts/resolveOptions';

/**
 * Yoga init is async (WASM compile); resolveOptions runs against its ACTUAL
 * computed output, so we await `loadYogaOnce()` once in `beforeAll`.
 *
 * The key seam under test: the model's flex tree leaves are ATOM ids, but the
 * returned bounds map must be keyed by MEMBER (direct child) ids — the resolver
 * runs Yoga with an atom-bounds intrinsic, then `expandAtomsToMembers` translates
 * each atom's resolved box back to its members. validate / rank / build never see
 * an atom id.
 */
let Yoga: Yoga;

beforeAll(async () => {
  Yoga = await loadYogaOnce();
});

/** Build a frame with `n` rect children of the given frame-local boxes. */
function buildScene(childBoxes: readonly { x: number; y: number; width: number; height: number }[]) {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 600 } });
  graph.addNode(frame);
  const childIds: string[] = [];
  for (const box of childBoxes) {
    const child = createNode('rect', { transform: box });
    graph.addNode(child, frame.id);
    childIds.push(child.id);
  }
  return { graph, frameId: frame.id, childIds };
}

describe('memberFrameLocalBox', () => {
  it('reads a direct child transform straight off the graph (already frame-local)', () => {
    const { graph, childIds } = buildScene([{ x: 12, y: 34, width: 56, height: 78 }]);
    expect(memberFrameLocalBox(graph, childIds[0]!)).toEqual({ x: 12, y: 34, width: 56, height: 78 });
  });
});

describe('resolveOptions', () => {
  it('returns bounds keyed by MEMBER ids (never atom ids) and respects the validate invariant', () => {
    // Two atoms, each grouping ONE distinct child. ORIGINALLY laid out side-by-side
    // (a row), so a stacked-column option is genuinely different — rankLayouts keeps
    // it (a near-identical echo of the original would be pruned). Atom bounds cover
    // their member.
    const { graph, frameId, childIds } = buildScene([
      { x: 0, y: 0, width: 180, height: 100 },
      { x: 200, y: 0, width: 180, height: 100 },
    ]);
    const [m0, m1] = childIds as [string, string];

    const atoms: Atom[] = [
      { id: 'atom-0', label: 'card', bounds: { x: 0, y: 0, width: 180, height: 100 }, memberIds: [m0] },
      { id: 'atom-1', label: 'card', bounds: { x: 200, y: 0, width: 180, height: 100 }, memberIds: [m1] },
    ];

    // A column that stacks the two atoms top-to-bottom (≠ the side-by-side original).
    const option: AltLayoutOption = {
      strategyName: 'stacked-column',
      tree: {
        style: { flexDirection: 'column', gap: 16 },
        children: [{ dataId: 'atom-0' }, { dataId: 'atom-1' }],
      },
    };

    const source = graph.getNode(frameId)!;
    const resolved = resolveOptions(Yoga, graph, source, [option], atoms);

    expect(resolved).toHaveLength(1);
    const bounds = resolved[0]!.bounds;

    // Keyed by MEMBER ids, not atom ids.
    const keys = new Set(bounds.keys());
    expect(keys.has('atom-0')).toBe(false);
    expect(keys.has('atom-1')).toBe(false);
    expect(keys.has(m0)).toBe(true);
    expect(keys.has(m1)).toBe(true);

    // bounds keys ⊆ the frame's child id set (the invariant validateLayout relies on).
    const childIdSet = new Set(graph.getChildIds(frameId));
    for (const id of keys) expect(childIdSet.has(id)).toBe(true);

    // The union of atoms[].memberIds equals the child id set.
    const memberUnion = new Set(atoms.flatMap((a) => a.memberIds));
    expect(memberUnion).toEqual(childIdSet);

    // A 2-atom column stacks members sensibly: m1 sits fully below m0 (non-overlapping in y).
    const b0 = bounds.get(m0)!;
    const b1 = bounds.get(m1)!;
    expect(b1.y).toBeGreaterThanOrEqual(b0.y + b0.height);
  });

  it('keeps members of a MULTI-member atom rigid (relative offsets preserved) after the column resolve', () => {
    // One atom groups TWO children (a card bg + its title); a second atom is a strip.
    const { graph, frameId, childIds } = buildScene([
      { x: 20, y: 100, width: 360, height: 120 }, // bg
      { x: 32, y: 110, width: 200, height: 20 }, // title (inside bg, offset +12,+10)
      { x: 20, y: 260, width: 360, height: 40 }, // strip
    ]);
    const [bg, title, strip] = childIds as [string, string, string];

    const atoms: Atom[] = [
      {
        id: 'atom-0',
        label: 'card',
        bounds: { x: 20, y: 100, width: 360, height: 120 },
        memberIds: [bg, title],
      },
      { id: 'atom-1', label: 'strip', bounds: { x: 20, y: 260, width: 360, height: 40 }, memberIds: [strip] },
    ];

    const option: AltLayoutOption = {
      strategyName: 'stacked-column',
      tree: {
        style: { flexDirection: 'column', gap: 16, padding: 16 },
        children: [{ dataId: 'atom-0' }, { dataId: 'atom-1' }],
      },
    };

    const source = graph.getNode(frameId)!;
    const resolved = resolveOptions(Yoga, graph, source, [option], atoms);
    expect(resolved).toHaveLength(1);
    const bounds = resolved[0]!.bounds;

    const bgBox = bounds.get(bg)!;
    const titleBox = bounds.get(title)!;
    const stripBox = bounds.get(strip)!;

    // Title stays rigid within its atom: offset +12,+10 from the bg, same sizes.
    expect(titleBox.x - bgBox.x).toBeCloseTo(12, 5);
    expect(titleBox.y - bgBox.y).toBeCloseTo(10, 5);
    expect(titleBox.width).toBe(200);
    expect(titleBox.height).toBe(20);

    // The strip atom stacks below the card atom (non-overlapping in y).
    expect(stripBox.y).toBeGreaterThanOrEqual(bgBox.y + 120);

    // Every member resolved, keyed by member id, all within the child set.
    const childIdSet = new Set(graph.getChildIds(frameId));
    expect(new Set(bounds.keys())).toEqual(childIdSet);
  });

  it('drops an option whose expansion is missing a member (fails validateLayout)', () => {
    const { graph, frameId, childIds } = buildScene([
      { x: 0, y: 0, width: 360, height: 100 },
      { x: 0, y: 120, width: 360, height: 100 },
    ]);
    const [m0, m1] = childIds as [string, string];

    // Atoms only cover m0; m1 is unaccounted for → expansion misses it → validate fails.
    const atoms: Atom[] = [
      { id: 'atom-0', label: 'card', bounds: { x: 0, y: 0, width: 360, height: 100 }, memberIds: [m0] },
    ];
    void m1;

    const option: AltLayoutOption = {
      strategyName: 'single',
      tree: { style: { flexDirection: 'column' }, children: [{ dataId: 'atom-0' }] },
    };

    const source = graph.getNode(frameId)!;
    const resolved = resolveOptions(Yoga, graph, source, [option], atoms);
    expect(resolved).toHaveLength(0);
  });
});
