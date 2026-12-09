import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { defaultTargetsForToken } from '../../../src/tokens/apply';
import { writeValueSourceEntries } from '../../../src/tokens/binding/valueSourceEntries';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';
import { type Stroke, type RGBA } from '@repo/paint';

const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };

/** An UNSTAMPED stroke (no `referenceId`) — the mis-target scenario. */
const stroke = (width: number): Stroke => ({
  paint: { type: 'solid', color: BLACK },
  weight: uniformValue(width),
  opacity: 1,
  position: 'center',
  visible: true,
});

/**
 * Regression for the fan-out `itemIndex` mis-target. `defaultTargetsForToken`
 * now stamps each collection target with its positional `itemIndex`, so binding
 * a token that fans out to ≥2 UNSTAMPED collection items stamps each item
 * correctly — instead of restamping `items[0]` for every target on the stale
 * in-transaction shadow (which left items[1..N] unbound + a dangling entry).
 *
 * The fan-out MUST run inside a `batchUpdate` to reproduce: only then is the
 * POJO shadow stale across the writes (matching production's `doc.atomic`),
 * so `ensureCollectionReferenceId`'s first-unstamped fallback would repeatedly
 * pick item 0. `itemIndex` pins each stamp to its exact item.
 */
describe('strokeWidth fan-out over unstamped strokes (itemIndex)', () => {
  it('binds EACH of two unstamped strokes distinctly — no dangling entry', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
    });
    node.components.strokes = { strokes: [stroke(1), stroke(3)] };
    graph.addNode(node);
    const id = node.id;

    const targets = defaultTargetsForToken(graph.getNode(id)!, 'strokeWidth');
    expect(targets).toHaveLength(2);
    expect(
      targets.map((t) => (t.kind === 'stroke' ? t.itemIndex : undefined)),
    ).toEqual([0, 1]);

    // One batched write — the shadow stays stale across the two stamps, the
    // exact condition under which the old first-unstamped fallback mis-targeted.
    graph.batchUpdate(() => {
      writeValueSourceEntries(
        graph,
        id,
        targets.map((target) => ({ target, source: '{border.width}' })),
      );
    });

    const after = graph.getNode(id)!;
    const strokes = after.components.strokes!.strokes;

    // BOTH strokes got a referenceId, and they are DISTINCT (not both on item 0).
    const ref0 = strokes[0]!.referenceId;
    const ref1 = strokes[1]!.referenceId;
    expect(ref0).toBeDefined();
    expect(ref1).toBeDefined();
    expect(ref0).not.toBe(ref1);

    // Two valueSources entries, each keyed off the matching stroke's id.
    const sources = after.components.valueSources!.sources;
    expect(Object.keys(sources)).toHaveLength(2);
    expect(sources[`stroke:${ref0}:width`]).toEqual({
      source: '{border.width}',
    });
    expect(sources[`stroke:${ref1}:width`]).toEqual({
      source: '{border.width}',
    });

    // No dangling entry: every entry key resolves to an existing item, and the
    // two entries land on DISTINCT items (0 and 1).
    const ids = strokes.map((s) => s.referenceId);
    const idx0 = ids.indexOf(ref0!);
    const idx1 = ids.indexOf(ref1!);
    expect(idx0).toBeGreaterThanOrEqual(0);
    expect(idx1).toBeGreaterThanOrEqual(0);
    expect(new Set([idx0, idx1])).toEqual(new Set([0, 1]));
  });
});
