import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { createInstanceNode, type BaseNode } from '@repo/engine/nodes';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import {
  autoLayoutComponentDesign,
  flushFrames,
  openProbeDoc,
  probeEngine,
  stubFrames,
  type ProbeEngine,
} from './invariants/_componentSourceEngines';

/**
 * What one edit of a main component costs, by how many copies are on the page:
 * the layers are laid out once per kind of copy and reader, never once per
 * copy. Only the copies' own records grow with their number.
 */
const DESIGN = autoLayoutComponentDesign('w-');
const [VARIANT] = DESIGN.family.variantIds;
const [LEAF] = DESIGN.family.leafIds;

let doc: WorkspaceDoc | undefined;
let probe: ProbeEngine | undefined;
beforeEach(stubFrames);
afterEach(async () => {
  probe?.engine.destroy();
  await doc?.destroy();
  probe = doc = undefined;
  vi.unstubAllGlobals();
});

async function openWithCopies(
  count: number,
  own: (index: number) => Partial<BaseNode['components']> = () => ({}),
) {
  const opened = await openProbeDoc();
  doc = opened.doc;
  const graph = () => doc!.getPage(opened.pageId)!.sceneGraph as SceneGraph;
  await doc.atomic('Paste', () => {
    for (const [node, parent] of DESIGN.nodes)
      graph().addNode(structuredClone(node), parent);
    for (let index = 0; index < count; index += 1) {
      const copy = createInstanceNode({
        transform: {
          x: 1000 + index * 90,
          y: 0,
          width: 50,
          height: 30,
          rotation: 0,
        },
        componentSetId: DESIGN.family.setId,
        variantId: VARIANT!,
      });
      copy.id = `copy-${index}`;
      Object.assign(copy.components, own(index));
      graph().addNode(copy, null);
    }
  });
  probe = probeEngine(doc, opened.pageId, false);
  flushFrames(4);
  /** How often layers were laid out while one edit reached the canvas. */
  const layoutsOf = async (edit: () => void) => {
    const before = probe!.engine.readWorkTotals().instanceTreeWalks;
    await doc!.atomic('Edit', edit);
    flushFrames(4);
    return probe!.engine.readWorkTotals().instanceTreeWalks - before;
  };
  /** The width each copy has on the canvas. */
  const wireWidths = () =>
    Array.from({ length: count }, (_, index) => {
      const id = probe!.serializer().internedId(`copy-${index}`)!;
      return probe!.pool.get(id)?.w;
    });
  return { graph, layoutsOf, wireWidths };
}

const widen = (graph: () => SceneGraph, width: number) => () =>
  graph().updateComponent(LEAF!, 'transform', { width });

describe('an edit of a component with many copies', () => {
  it('lays its layers out as often for forty copies as for two', async () => {
    const few = await openWithCopies(2);
    const some = await few.layoutsOf(widen(few.graph, 55));
    expect(some).toBeGreaterThan(0);
    probe!.engine.destroy();
    await doc!.destroy();

    const many = await openWithCopies(40);
    expect(await many.layoutsOf(widen(many.graph, 55))).toBe(some);
    // Every copy still shows the edit.
    const [first] = many.wireWidths();
    expect(first).toBeGreaterThan(55);
    expect(many.wireWidths()).toEqual(Array(40).fill(first));
  });

  it('lays out copies with changes of their own once per change', async () => {
    const hidden = (index: number) =>
      index % 2 === 0
        ? {}
        : {
            instanceOverrides: {
              properties: [
                {
                  layerPath: [componentLayerId(LEAF!)],
                  property: {
                    kind: 'component-field' as const,
                    component: 'appearance' as const,
                    path: ['visible'] as const,
                  },
                  value: { kind: 'value' as const, value: false },
                },
              ],
            },
          };
    const alike = await openWithCopies(40);
    const one = await alike.layoutsOf(widen(alike.graph, 55));
    probe!.engine.destroy();
    await doc!.destroy();

    const mixed = await openWithCopies(40, hidden);
    // The two copies the design itself places are of the first kind.
    expect(await mixed.layoutsOf(widen(mixed.graph, 55))).toBeLessThanOrEqual(
      2 * one,
    );
    const widths = mixed.wireWidths();
    expect(new Set(widths).size).toBe(2);
    expect(widths[1]).toBeLessThan(widths[0]!);
  });
});
