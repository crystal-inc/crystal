/**
 * Crystal's half of canvas sync, against a real `WorkspaceDoc`.
 *
 * Two things are pinned here that no other suite reaches.
 *
 * **The five the registry declared and nothing carried.** The client's half is
 * covered against the real figma adapter in `@repo/canvas-sync`; this is the
 * other end of the same round trip, and the values have to be the SAME neutral
 * shapes or nothing will ever compare equal and the two canvases will push the
 * same layout at each other for ever.
 *
 * **A refusal costs the VALUE, not the element.** This read used to wrap a whole
 * node in one `try`, so one value the neutral model cannot express cost the
 * entire node — and its subtree with it. The same shape produced `0 in sync` on
 * the figma side and a poisoned write frame in CRY-171. The distinction is drawn
 * by TYPE: a typed capability refusal names the value and the node still
 * crosses; anything else still drops the node.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine';
import type { SyncPropertyValue } from '@repo/canvas-sync/properties';
import { createWorkspaceDocumentPort } from '@/features/canvas-sync/workspaceDocumentPort';

let doc: WorkspaceDoc;
let pageId: string;
let port: ReturnType<typeof createWorkspaceDocumentPort>;

beforeEach(async () => {
  doc = await WorkspaceTesting.open({ workspaceId: `port-${Math.random().toString(36).slice(2)}` });
  pageId = doc.getPages()[0]!.id;
  port = createWorkspaceDocumentPort({ doc, currentPageId: () => pageId });
});

afterEach(async () => {
  await doc.destroy();
});

const graph = () => doc.getPage(pageId)!.sceneGraph;

/** Put a node on the page, the way a person drawing one would. */
const draw = async (node: BaseNode, parentId: string | null = null): Promise<BaseNode> => {
  await doc.atomic('Draw', () => {
    graph().addNode(node, parentId);
  });
  return node;
};

const frame = (name: string): BaseNode => {
  const node = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } });
  node.name = name;
  return node;
};

const rectangle = (name: string): BaseNode => {
  const node = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 } });
  node.name = name;
  return node;
};

const read = (id: string) => port.readPage(pageId).nodes.find((node) => node.id === id);

const apply = (operations: Parameters<typeof port.applyOperations>[2]) =>
  port.applyOperations(pageId, 'Sync', operations);

const FLEX = {
  mode: 'horizontal',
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
} as const;

const GRID = {
  pattern: 'columns',
  visible: true,
  color: '#ff000033',
  count: 12,
  size: 60,
  gutter: 20,
  margin: 16,
  alignment: 'stretch',
} as const;

describe('reading the five the registry has always declared', () => {
  it("reports a container's clip toggle, and nothing at all on a shape", async () => {
    const card = await draw(frame('Card'));
    const shape = await draw(rectangle('Chip'));

    // Crystal's own default for a fresh frame, reported as a value rather than
    // assumed: the far side has to be told what this one is.
    expect(read(card.id)?.properties.clipContent).toBe(true);
    // Absent, not `false`. A rectangle neither clips nor fails to clip, and
    // reporting `false` would ask the far side to turn off a switch that is not
    // there.
    expect(read(shape.id)?.properties).not.toHaveProperty('clipContent');
  });

  it('reports constraints on every node, defaulting to the neutral default', async () => {
    const shape = await draw(rectangle('Chip'));

    // Reported even where the node carries no component, because the far side
    // reports them on every node and its own default IS min/min. A side that
    // answered "absent" would have the reconciler leave the property alone, and
    // a designer pinning an element in figma would watch it never cross.
    expect(read(shape.id)?.properties.constraints).toEqual({ horizontal: 'min', vertical: 'min' });

    await doc.atomic('Pin', () => {
      graph().updateComponent(shape.id, 'constraints', { horizontal: 'stretch', vertical: 'max' });
    });

    expect(read(shape.id)?.properties.constraints).toEqual({ horizontal: 'stretch', vertical: 'max' });
  });

  it("reports a container's layout grids as a hex colour, and an empty overlay as empty", async () => {
    const card = await draw(frame('Card'));
    expect(read(card.id)?.properties.layoutGrids).toEqual([]);

    await doc.atomic('Grid', () => {
      graph().updateComponent(card.id, 'layoutGrids', {
        grids: [{ ...GRID, color: { r: 1, g: 0, b: 0, a: 0.2 } }],
      });
    });

    expect(read(card.id)?.properties.layoutGrids).toEqual([{ ...GRID, color: '#ff000033' }]);
  });

  it('reports no auto layout as null, and a layout as the neutral shape', async () => {
    const row = await draw(frame('Row'));
    // `null` is what lets a container that STOPS being one say so. Absent would
    // read as "cannot report", and the far side would keep the layout for ever.
    expect(read(row.id)?.properties.flexLayout).toBeNull();

    await doc.atomic('Lay out', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
    });

    expect(read(row.id)?.properties.flexLayout).toEqual(FLEX);
  });

  it("reports a child's sizing only while its parent has a layout to state it against", async () => {
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Size', () => {
      graph().updateComponent(slot.id, 'layoutChild', {
        sizingAlongPrimary: 'fill',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
      });
    });

    // The parent has no flow yet, so there is nothing for the child's config to
    // be stated along — and nothing has been LOST, so it is absent rather than
    // null.
    expect(read(slot.id)?.properties).not.toHaveProperty('flexChild');

    await doc.atomic('Lay out', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
    });

    expect(read(slot.id)?.properties.flexChild).toEqual({
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
  });

  it("reports the default on a laid-out child that has never been given a config", async () => {
    // The far side reports one on EVERY child of an auto-layout parent. A side
    // that answered "absent" would have the reconciler leave the property alone
    // — a property only one side reports is not carried — so a designer setting
    // a child to FILL in figma would watch it never cross.
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Lay out', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
    });

    expect(graph().getNode(slot.id)?.components.layoutChild).toBeUndefined();
    expect(read(slot.id)?.properties.flexChild).toEqual({
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
  });
});

describe('writing them back', () => {
  const update = (nodeId: string, properties: Record<string, SyncPropertyValue>) =>
    apply([{ kind: 'update', nodeId, properties }]);

  it('round-trips every one of them through the document unchanged', async () => {
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);

    await update(row.id, {
      clipContent: false,
      constraints: { horizontal: 'stretch', vertical: 'scale' } as unknown as SyncPropertyValue,
      layoutGrids: [GRID] as unknown as SyncPropertyValue,
      flexLayout: FLEX as unknown as SyncPropertyValue,
    });
    await update(slot.id, {
      flexChild: {
        sizingAlongPrimary: 'fill',
        sizingAlongCross: 'hug',
        isAbsolute: true,
        minWidth: 40,
      } as unknown as SyncPropertyValue,
    });

    // The read is the inverse of the write, so what comes back is what went in.
    // That is the property that matters: a value that changed shape on the way
    // through would compare unequal for ever and the two pages would push it at
    // each other on every pass.
    const back = read(row.id)!.properties;
    expect(back.clipContent).toBe(false);
    expect(back.constraints).toEqual({ horizontal: 'stretch', vertical: 'scale' });
    expect(back.layoutGrids).toEqual([GRID]);
    expect(back.flexLayout).toEqual(FLEX);
    expect(read(slot.id)?.properties.flexChild).toEqual({
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'hug',
      isAbsolute: true,
      minWidth: 40,
    });
  });

  it('carries a CLAMP being removed, which a merged write never could', async () => {
    // The neutral child config omits an absent clamp, so a partial patch would
    // keep the old one — it would be read back, re-sent, and the two pages would
    // push the same value at each other for ever. The same merge would leave an
    // `alignSelf` in place permanently, and a node carrying one reports
    // `flexChild` as unreadable, so there would be no way back.
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Lay out', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
    });

    await update(slot.id, {
      flexChild: {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
        minWidth: 40,
      } as unknown as SyncPropertyValue,
    });
    expect(read(slot.id)?.properties.flexChild).toMatchObject({ minWidth: 40 });

    await update(slot.id, {
      flexChild: {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
      } as unknown as SyncPropertyValue,
    });

    expect(read(slot.id)?.properties.flexChild).toEqual({
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
  });

  it('repairs a node whose alignSelf made its flex-child config unreadable', async () => {
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Align', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
      graph().updateComponent(slot.id, 'layoutChild', {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
        alignSelf: 'max',
      });
    });
    expect(read(slot.id)?.unreadable).toEqual([
      { property: 'flexChild', detail: expect.stringContaining('alignSelf') },
    ]);

    await update(slot.id, {
      flexChild: {
        sizingAlongPrimary: 'fill',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
      } as unknown as SyncPropertyValue,
    });

    expect(read(slot.id)).not.toHaveProperty('unreadable');
    expect(read(slot.id)?.properties.flexChild).toEqual({
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
  });

  it('takes a layout away when the far side does', async () => {
    const row = await draw(frame('Row'));
    await update(row.id, { flexLayout: FLEX as unknown as SyncPropertyValue });
    expect(read(row.id)?.properties.flexLayout).toEqual(FLEX);

    await update(row.id, { flexLayout: null });

    expect(read(row.id)?.properties.flexLayout).toBeNull();
    expect(graph().getNode(row.id)?.components.children?.layout ?? null).toBeNull();
  });

  it('carries them on a CREATE too, not only on an update', async () => {
    const [created] = await apply([
      {
        kind: 'create',
        ref: 'ref-1',
        nodeKind: 'frame',
        parentId: null,
        after: null,
        componentId: null,
        properties: {
          name: 'Born',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          clipContent: true,
          constraints: { horizontal: 'center', vertical: 'center' } as unknown as SyncPropertyValue,
          layoutGrids: [GRID] as unknown as SyncPropertyValue,
          flexLayout: FLEX as unknown as SyncPropertyValue,
        },
      },
    ]);

    const born = read(created!.nodeId)!.properties;
    expect(born.clipContent).toBe(true);
    expect(born.constraints).toEqual({ horizontal: 'center', vertical: 'center' });
    expect(born.layoutGrids).toEqual([GRID]);
    expect(born.flexLayout).toEqual(FLEX);
  });

  it('lands the whole frame as ONE undo entry, however many of them it carries', async () => {
    const row = await draw(frame('Row'));
    const before = doc.undo.undoStackLength;

    await update(row.id, {
      clipContent: false,
      constraints: { horizontal: 'max', vertical: 'max' } as unknown as SyncPropertyValue,
      layoutGrids: [GRID] as unknown as SyncPropertyValue,
      flexLayout: FLEX as unknown as SyncPropertyValue,
    });

    // One incoming frame is one action on the other side, so it has to be one
    // step back on this one — a loop of writes would land the same document and
    // still be wrong.
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });
});

describe('a value this side cannot express costs the value, not the element', () => {
  it('names a wrapping auto layout and still carries the frame', async () => {
    // Crystal's layout config carries a `wrap`; the neutral one is a canonical
    // no-wrap container. Reading it flat would put a visibly different document
    // on the other canvas, so it is refused — and the frame still crosses.
    const row = await draw(frame('Row'));
    const inside = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Wrap', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX, wrap: true } });
    });

    const page = port.readPage(pageId);
    const read_ = page.nodes.find((node) => node.id === row.id);

    // The node crossed, and so did its child. That is the whole distinction:
    // one whole-node `try` used to cost the container AND everything in it.
    expect(read_).toBeDefined();
    expect(page.nodes.map((node) => node.id)).toContain(inside.id);
    expect(page.dropped).toEqual([]);
    // …and the loss is NAMED against the value, so an absence cannot be read as
    // "this frame has no layout".
    expect(read_).not.toHaveProperty('properties.flexLayout');
    expect(read_?.unreadable).toEqual([
      { property: 'flexLayout', detail: expect.stringContaining('no-wrap') },
    ]);
  });

  it("names a per-child alignment override the neutral model has no field for", async () => {
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Align', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
      graph().updateComponent(slot.id, 'layoutChild', {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
        alignSelf: 'max',
      });
    });

    const read_ = read(slot.id);
    expect(read_?.properties).not.toHaveProperty('flexChild');
    expect(read_?.unreadable).toEqual([
      { property: 'flexChild', detail: expect.stringContaining('alignSelf') },
    ]);
  });

  it('carries no `unreadable` at all on an ordinary node', async () => {
    // Absent rather than empty, so the common node grows no extra shape and a
    // reader cannot mistake "nothing refused" for "this reader does not say".
    const shape = await draw(rectangle('Chip'));

    expect(read(shape.id)).not.toHaveProperty('unreadable');
  });

  it("names an unreadable FILL and keeps the node, rather than losing the element over it", async () => {
    // The case the comment on this ticket predicted: Crystal's values are
    // already neutral by the time they are read, so the first one that does not
    // round-trip is a paint the neutral model has no member for. An angular
    // gradient is one, and until now it cost the whole node — and the subtree
    // under it.
    const card = await draw(frame('Card'));
    const inside = await draw(rectangle('Chip'), card.id);
    await doc.atomic('Paint', () => {
      graph().replaceCollectionItems(card.id, 'fills', [
        {
          paint: {
            type: 'angular-gradient',
            center: { x: 0.5, y: 0.5 },
            angle: 0,
            stops: [
              { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        } as never,
      ]);
    });

    const page = port.readPage(pageId);
    const read_ = page.nodes.find((node) => node.id === card.id);

    expect(page.dropped).toEqual([]);
    expect(page.nodes.map((node) => node.id)).toContain(inside.id);
    // Absent, NOT empty: an empty list would say "this frame has no fill",
    // which is false, and silent at the same time.
    expect(read_?.properties).not.toHaveProperty('fills');
    expect(read_?.unreadable).toEqual([{ property: 'fills', detail: expect.stringContaining('angular') }]);
    // Everything else about the node still crossed.
    expect(read_?.properties.name).toBe('Card');
    expect(read_?.properties.clipContent).toBe(true);
  });

  it('still drops the whole node when the read fails for a reason nothing understands', async () => {
    // The other half of the distinction, and the reason it is drawn by TYPE: a
    // read that failed for a reason nothing here understands says nothing about
    // which part of the answer is trustworthy, and a node read half-way is not a
    // node. A layout grid with no colour is one — the scene schema accepts it
    // and the neutral conversion cannot describe it.
    const card = await draw(frame('Card'));
    await doc.atomic('Break', () => {
      graph().updateComponent(card.id, 'layoutGrids', {
        grids: [{ pattern: 'columns', visible: true, count: 1, size: 1, gutter: 0, margin: 0, alignment: 'min' } as never],
      });
    });

    const page = port.readPage(pageId);

    expect(page.nodes.map((node) => node.id)).not.toContain(card.id);
    expect(page.dropped.map((drop) => [drop.nodeId, drop.reason])).toEqual([[card.id, 'UnreadableProperty']]);
  });
});

describe('a malformed value from the wire', () => {
  it('is refused rather than written into the document', async () => {
    // The protocol parser bounds the ENVELOPE, not a property's value, and
    // Crystal's scene schema is lenient about a layout — so a malformed one
    // would land in the document and be read back for ever. The assertion is
    // the SDK's own, the same one its write path runs.
    const row = await draw(frame('Row'));

    await expect(
      apply([
        {
          kind: 'update',
          nodeId: row.id,
          properties: { flexLayout: { ...FLEX, mode: 'diagonal' } as unknown as SyncPropertyValue },
        },
      ]),
    ).rejects.toThrow();

    expect(read(row.id)?.properties.flexLayout).toBeNull();
  });

  it('is refused for a flex-child config too', async () => {
    const row = await draw(frame('Row'));
    const slot = await draw(rectangle('Slot'), row.id);
    await doc.atomic('Lay out', () => {
      graph().updateComponent(row.id, 'children', { layout: { ...FLEX } });
    });

    await expect(
      apply([
        {
          kind: 'update',
          nodeId: slot.id,
          properties: {
            flexChild: { sizingAlongPrimary: 'enormous', sizingAlongCross: 'fixed', isAbsolute: false } as unknown as SyncPropertyValue,
          },
        },
      ]),
    ).rejects.toThrow();
  });
});
