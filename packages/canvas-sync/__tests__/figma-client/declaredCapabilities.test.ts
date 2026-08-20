/// <reference types="@figma/plugin-typings" />

/**
 * The five the registry declared available and nothing carried, round-tripped
 * against the real figma adapter.
 *
 * The reconciler's own table tests prove the DECISION; these prove the two ends
 * agree about the value, which is the half a table over literals cannot reach.
 * That distinction is not academic here: every one of these five had a working
 * write path and no read path at all, so a suite that only asserted "Crystal
 * asked for it" would have passed for the whole time the gap existed.
 *
 * See `_pairedFigma.ts` for what is real in this harness and what is not.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, propertyChange, type PairedFigma, type PairFigmaOptions } from './_pairedFigma';
import { documentNode } from '../session/_fakeDocument';
import type { SyncPropertyValue } from '../../src/properties';

let paired: PairedFigma | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  paired?.dispose();
  paired = undefined;
  vi.useRealTimers();
});

/** The Crystal-side node the pairing adopted from figma, by the name a designer reads. */
const crystalNode = (name: string) => {
  const node = paired!.document.nodes().find((entry) => entry.properties.name === name);
  expect(node, `the pairing should have adopted figma’s "${name}"`).toBeDefined();
  return node!;
};

type FigmaSeed = NonNullable<PairFigmaOptions['figmaSeed']>;

const seedFrame = (name: string): FigmaSeed => (fake) => {
  const frame = fake.makeNode('FRAME');
  frame.name = name;
  fake.page.appendChild(frame);
};

describe('figma → Crystal: the values arrive', () => {
  it("carries a frame's clip toggle, its constraints and its layout grids", async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const frame = fake.makeNode('FRAME');
        frame.name = 'Card';
        frame.clipsContent = true;
        frame.constraints = { horizontal: 'STRETCH', vertical: 'MAX' };
        frame.layoutGrids = [
          { pattern: 'COLUMNS', alignment: 'STRETCH', gutterSize: 20, count: 12, sectionSize: 60, offset: 16, visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 } },
        ] as never;
        fake.page.appendChild(frame);
      },
    });

    const card = crystalNode('Card');
    expect(card.properties.clipContent).toBe(true);
    expect(card.properties.constraints).toEqual({ horizontal: 'stretch', vertical: 'max' });
    expect(card.properties.layoutGrids).toEqual([
      { pattern: 'columns', visible: true, color: '#ff00001a', count: 12, size: 60, gutter: 20, margin: 16, alignment: 'stretch' },
    ]);
  });

  it('carries an auto-layout container and the child inside it', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const frame = fake.makeNode('FRAME');
        frame.name = 'Row';
        frame.layoutMode = 'HORIZONTAL';
        frame.itemSpacing = 8;
        frame.paddingLeft = 4;
        fake.page.appendChild(frame);
        const inside = fake.makeNode('RECTANGLE');
        inside.name = 'Slot';
        inside.layoutSizingHorizontal = 'FILL';
        frame.appendChild!(inside);
      },
    });

    expect(crystalNode('Row').properties.flexLayout).toMatchObject({
      mode: 'horizontal',
      gap: 8,
      paddingLeft: 4,
    });
    expect(crystalNode('Slot').properties.flexChild).toMatchObject({
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
  });

  it("carries an image paint's tone, crop and tile scale, which is where imageAdjust rides", async () => {
    // `node.imageAdjust` gets no carried property of its own: figma has no image
    // NODE at all and projects a node's image properties onto its image PAINT,
    // which the neutral `ImagePaint` models in full. So the whole patch crosses
    // inside `fills`, and a property beside it would put the same value on the
    // wire twice.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Photo';
        rect.fills = [
          {
            type: 'IMAGE',
            imageHash: 'abc',
            scaleMode: 'TILE',
            scalingFactor: 0.5,
            filters: { exposure: 0.25, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
          },
        ] as never;
        fake.page.appendChild(rect);
      },
    });

    expect((crystalNode('Photo').properties.fills as readonly unknown[])[0]).toMatchObject({
      type: 'image',
      scaleMode: 'tile',
      tileScale: 0.5,
      adjustments: expect.objectContaining({ exposure: 0.25 }),
    });
  });

  it('reports no auto layout as null, which is what lets one be taken away', async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Plain') });

    expect(crystalNode('Plain').properties.flexLayout).toBeNull();
  });

  it('goes quiet once the values have crossed, rather than pushing them back and forth', async () => {
    // The failure a new carried property makes easy: the two sides read one
    // value into two shapes that never compare equal, so every pass produces
    // the same operation and the pairing never settles. The harness fails a
    // test that is still talking after forty cranks, so `settle()` returning is
    // most of the assertion — this states the rest of it, per property, so a
    // regression names the value rather than timing out.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const frame = fake.makeNode('FRAME');
        frame.name = 'Row';
        frame.clipsContent = true;
        frame.constraints = { horizontal: 'STRETCH', vertical: 'MAX' };
        frame.layoutMode = 'HORIZONTAL';
        frame.layoutGrids = [
          { pattern: 'GRID', sectionSize: 8, visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 } },
        ] as never;
        fake.page.appendChild(frame);
        const inside = fake.makeNode('RECTANGLE');
        inside.name = 'Slot';
        frame.appendChild!(inside);
      },
    });

    await paired.settle();

    expect(paired.pairing()?.pendingClientOperations).toEqual([]);
    expect(paired.pairing()?.rejected).toEqual([]);
    expect(paired.pairing()?.writeRefusals).toEqual([]);
    expect(paired.pairing()?.unreadableValues).toEqual([]);
  });
});

describe('Crystal → figma: the values land', () => {
  it("turns a frame's clipping on", async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Card') });
    expect(paired.named('Card')?.clipsContent).toBe(false);

    paired.document.edit(crystalNode('Card').id, { clipContent: true });
    await paired.settle();

    expect(paired.named('Card')?.clipsContent).toBe(true);
    expect(paired.pairing()?.writeRefusals).toEqual([]);
  });

  it('pins a node to the other side of its parent', async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Card') });

    paired.document.edit(crystalNode('Card').id, {
      constraints: { horizontal: 'max', vertical: 'scale' } as unknown as SyncPropertyValue,
    });
    await paired.settle();

    expect(paired.named('Card')?.constraints).toEqual({ horizontal: 'MAX', vertical: 'SCALE' });
  });

  it('lays a grid over a frame', async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Card') });

    paired.document.edit(crystalNode('Card').id, {
      layoutGrids: [
        { pattern: 'rows', visible: true, color: '#00ff0033', count: 4, size: 40, gutter: 8, margin: 12, alignment: 'min' },
      ] as unknown as SyncPropertyValue,
    });
    await paired.settle();

    expect(paired.named('Card')?.layoutGrids).toEqual([
      { pattern: 'ROWS', alignment: 'MIN', gutterSize: 8, count: 4, sectionSize: 40, offset: 12, visible: true, color: expect.objectContaining({ g: 1 }) },
    ]);
  });

  it('makes a frame an auto-layout container, and then takes the layout away again', async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Row') });
    expect(paired.named('Row')?.layoutMode).toBe('NONE');

    paired.document.edit(crystalNode('Row').id, {
      flexLayout: {
        mode: 'vertical',
        primaryAxisAlign: 'center',
        crossAxisAlign: 'max',
        paddingTop: 1,
        paddingRight: 2,
        paddingBottom: 3,
        paddingLeft: 4,
        gap: 5,
        itemReverseZIndex: true,
        widthSizing: 'hug',
        heightSizing: 'fixed',
      } as unknown as SyncPropertyValue,
    });
    await paired.settle();

    expect(paired.named('Row')).toMatchObject({
      layoutMode: 'VERTICAL',
      primaryAxisAlignItems: 'CENTER',
      counterAxisAlignItems: 'MAX',
      itemSpacing: 5,
      paddingLeft: 4,
      layoutSizingHorizontal: 'HUG',
      layoutSizingVertical: 'FIXED',
    });

    // …and back. Without a value for "no layout" a container that stopped being
    // one could never say so, and figma would keep this row for ever.
    paired.document.edit(crystalNode('Row').id, { flexLayout: null });
    await paired.settle();

    expect(paired.named('Row')?.layoutMode).toBe('NONE');
    expect(paired.pairing()?.writeRefusals).toEqual([]);
  });

  it("sets a child's sizing along its parent's axes", async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const frame = fake.makeNode('FRAME');
        frame.name = 'Row';
        frame.layoutMode = 'HORIZONTAL';
        fake.page.appendChild(frame);
        const inside = fake.makeNode('RECTANGLE');
        inside.name = 'Slot';
        frame.appendChild!(inside);
      },
    });

    paired.document.edit(crystalNode('Slot').id, {
      flexChild: {
        sizingAlongPrimary: 'fill',
        sizingAlongCross: 'fixed',
        isAbsolute: true,
        minWidth: 40,
      } as unknown as SyncPropertyValue,
    });
    await paired.settle();

    expect(paired.named('Slot')).toMatchObject({
      layoutSizingHorizontal: 'FILL',
      layoutSizingVertical: 'FIXED',
      layoutPositioning: 'ABSOLUTE',
      minWidth: 40,
    });
    expect(paired.pairing()?.writeRefusals).toEqual([]);
  });
});

describe('a node CREATED inside an auto-layout frame', () => {
  it('reaches figma, sizing and all — the write waits until the node is in its parent', async () => {
    // A flex-child config is stated against a PARENT, and figma refuses it for a
    // node that is not that parent's direct child yet. A create stages its
    // properties before it is placed, so writing this inline refused every node
    // drawn inside an auto-layout frame — permanently, because the
    // frame-splitting retry re-ran the same order. CRY-157's third user story
    // ("an element I create in Crystal appears in Figma") was dead for them.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const frame = fake.makeNode('FRAME');
        frame.name = 'Row';
        frame.layoutMode = 'HORIZONTAL';
        fake.page.appendChild(frame);
      },
    });
    const row = crystalNode('Row');

    paired.document.add(
      documentNode('doc-fresh', {
        parentId: row.id,
        properties: {
          name: 'Fresh',
          x: 0,
          y: 0,
          width: 20,
          height: 20,
          flexChild: {
            sizingAlongPrimary: 'fill',
            sizingAlongCross: 'fixed',
            isAbsolute: false,
          } as unknown as SyncPropertyValue,
        },
      }),
    );
    await paired.settle();

    expect(paired.pairing()?.writeRefusals).toEqual([]);
    expect(paired.named('Fresh')).toBeDefined();
    expect(paired.named('Fresh')?.layoutSizingHorizontal).toBe('FILL');
  });
});

describe('a node MOVED and re-sized in one action', () => {
  it("states its sizing against the parent it is moving TO, not the one it is leaving", async () => {
    // Deferring a write until after placement does not change which parent it
    // NAMES, and that distinction cost a whole frame: the write named the parent
    // the node was LEAVING, so it refused on parentage after the move had
    // happened — permanently, because the frame-splitting retry re-ran the same
    // order. Worse than the defect it was fixing, which at least landed the move.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        for (const name of ['Row', 'Other']) {
          const frame = fake.makeNode('FRAME');
          frame.name = name;
          frame.layoutMode = 'HORIZONTAL';
          fake.page.appendChild(frame);
        }
        const slot = fake.makeNode('RECTANGLE');
        slot.name = 'Slot';
        fake.page.children.find((node) => node.name === 'Row')!.appendChild!(slot);
      },
    });

    // One Crystal action: the node changes parent AND its sizing in the row.
    paired.document.move(crystalNode('Slot').id, crystalNode('Other').id);
    paired.document.edit(crystalNode('Slot').id, {
      flexChild: {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
        minWidth: 40,
      } as unknown as SyncPropertyValue,
    });
    await paired.settle();

    expect(paired.pairing()?.writeRefusals).toEqual([]);
    expect(paired.named('Slot')?.parent?.name).toBe('Other');
    expect(paired.named('Slot')?.minWidth).toBe(40);
  });
});

describe('a change figma announces about one of them is read rather than ignored', () => {
  it("re-reads the node when figma says its clip toggle moved", async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Card') });
    const card = paired.named('Card')!;

    // A person changed it in figma. The change vocabulary is figma's own word —
    // `clipsContent`, not the neutral one — which is the whole reason the alias
    // table exists.
    card.clipsContent = true;
    paired.announce([propertyChange(card, ['clipsContent'])]);
    await paired.settle();

    expect(crystalNode('Card').properties.clipContent).toBe(true);
  });

  it("re-reads the node when figma says its auto layout moved, under any of its eight words", async () => {
    paired = await pairFigma({ figmaSeed: seedFrame('Row') });
    const row = paired.named('Row')!;

    row.layoutMode = 'HORIZONTAL';
    row.itemSpacing = 12;
    // `itemSpacing` alone, deliberately: figma announces exactly the fields that
    // changed, and a table that only knew `layoutMode` would go silent on a
    // designer nudging the gap.
    paired.announce([propertyChange(row, ['layoutMode', 'itemSpacing'])]);
    await paired.settle();

    expect(crystalNode('Row').properties.flexLayout).toMatchObject({ mode: 'horizontal', gap: 12 });
  });
});
