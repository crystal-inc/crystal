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
  port = createWorkspaceDocumentPort({ doc });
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

const read = (id: string) => port.read().nodes.find((node) => node.id === id);

/** One frame of node operations, as one labeled action. Pages get their own helper. */
const apply = (operations: Parameters<typeof port.applyOperations>[2]) =>
  port.applyOperations('Sync', [], operations, 'settle');

const applyPages = (pageOperations: Parameters<typeof port.applyOperations>[1]) =>
  port.applyOperations('Sync', pageOperations, [], 'settle');

/** A person adding a page in Crystal, with no pairing involved. */
const addPage = async (name: string): Promise<string> => {
  let id = '';
  await doc.atomic('Add page', () => {
    id = doc.addPage(name);
  });
  return id;
};

/** Put a node on a NAMED page, the way a person drawing on it would. */
const drawOn = async (onPageId: string, node: BaseNode, parentId: string | null = null): Promise<BaseNode> => {
  await doc.atomic('Draw', () => {
    doc.getPage(onPageId)!.sceneGraph.addNode(node, parentId);
  });
  return node;
};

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
    const { nodes: created } = await apply([
      {
        kind: 'create',
        ref: 'ref-1',
        nodeKind: 'frame',
        pageId,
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

    const born = read(created[0]!.nodeId)!.properties;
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

    const page = port.read();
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

    const page = port.read();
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

    const page = port.read();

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

describe('the port answers about the whole DOCUMENT, pages and all', () => {
  it('reads every page and says which page each element is on', async () => {
    const second = await addPage('Settings');
    await draw(rectangle('Hero'));
    await drawOn(second, rectangle('Toggle'));

    const read = port.read();

    expect(read.pages.map((page) => [page.name, page.index])).toEqual([
      ['Page 1', 0],
      ['Settings', 1],
    ]);
    const byPage = new Map(read.pages.map((page) => [page.id, page.name]));
    expect(read.nodes.map((node) => [byPage.get(node.pageId), node.properties.name])).toEqual([
      ['Page 1', 'Hero'],
      ['Settings', 'Toggle'],
    ]);
  });

  it('identifies the document by what it was CREATED as, not by how it was opened', async () => {
    // A pairing is filed under this id. `doc.id` is whatever the caller passed
    // when it opened the document; the meta key is what the document IS, and it
    // travels with the document's own updates — so reopening under a different
    // handle still finds the pairing rather than adopting one side again.
    const meta = doc.ydoc.getMap<unknown>('meta');
    expect(port.file()).toEqual({ id: meta.get('workspaceId'), name: meta.get('workspaceName') });
  });

  it('makes, renames, reorders and removes a page', async () => {
    const depth = doc.undo.undoStackLength;
    const { pages: created } = await applyPages([
      { kind: 'create-page', ref: 'ref-page', name: 'Drafts', after: doc.getPages()[0]!.id },
    ]);

    expect(created.map((entry) => entry.ref)).toEqual(['ref-page']);
    const made = created[0]!.pageId;
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1', 'Drafts']);

    await applyPages([{ kind: 'rename-page', pageId: made, name: 'Explorations' }]);
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1', 'Explorations']);

    await applyPages([{ kind: 'move-page', pageId: made, after: null }]);
    expect(doc.getPages().map((page) => page.name)).toEqual(['Explorations', 'Page 1']);

    // FORWARD, which is the case an index read before the move gets wrong: the
    // page is currently before its anchor, so counting it lands one seat too far
    // right. `seatAfter` excludes the moving page, and every applier uses it.
    await applyPages([{ kind: 'move-page', pageId: made, after: doc.getPages()[1]!.id }]);
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1', 'Explorations']);

    await applyPages([{ kind: 'delete-page', pageId: made }]);
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1']);

    expect(doc.undo.undoStackLength).toBe(depth + 5);
    expect(doc.undo.peekUndoLabel()).toBe('Sync');
    await doc.undo.undoAsync();
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1', 'Explorations']);
    await doc.undo.undoAsync();
    expect(doc.getPages().map((page) => page.name)).toEqual(['Explorations', 'Page 1']);
    await doc.undo.undoAsync();
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1', 'Explorations']);
    await doc.undo.undoAsync();
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1', 'Drafts']);
    await doc.undo.undoAsync();
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1']);
    for (let step = 0; step < 5; step += 1) await doc.undo.redoAsync();
    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1']);
  });

  it('creates a page and the content on it inside ONE undo entry', async () => {
    // The reason pages share the frame's action rather than getting one of
    // their own: an undo that took the content back and left the page behind
    // would leave a page nobody made.
    const depth = doc.undo.undoStackLength;
    const { pages, nodes } = await port.applyOperations(
      'Sync',
      [{ kind: 'create-page', ref: 'ref-page', name: 'Drafts', after: null }],
      [
        {
          kind: 'create',
          ref: 'ref-node',
          nodeKind: 'rect',
          pageId: 'ref-page',
          parentId: null,
          after: null,
          componentId: null,
          properties: { name: 'Sketch', x: 1, y: 2, width: 10, height: 10 },
        },
      ],
      'settle',
    );

    expect(doc.undo.undoStackLength).toBe(depth + 1);
    // The node landed on the page this same action built, named by the `ref`
    // the frame gave it — nothing was matched up afterwards.
    const page = doc.getPage(pages[0]!.pageId)!;
    expect(page.sceneGraph.getNode(nodes[0]!.nodeId)?.name).toBe('Sketch');

    await doc.undo.undoAsync();
    expect(doc.getPage(pages[0]!.pageId)).toBeUndefined();
    await doc.undo.redoAsync();
    expect(doc.getPage(pages[0]!.pageId)?.sceneGraph.getNode(nodes[0]!.nodeId)?.name).toBe('Sketch');
  });

  it('takes a page away with everything on it', async () => {
    const second = await addPage('Settings');
    await drawOn(second, rectangle('Toggle'));
    expect(port.read().nodes).toHaveLength(1);

    await applyPages([{ kind: 'delete-page', pageId: second }]);

    expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1']);
    expect(port.read().nodes).toEqual([]);
  });

  it('hears a change on a page made AFTER the observer was attached', async () => {
    // The case a per-page subscription taken at pairing time cannot answer, and
    // the one this ticket exists to carry.
    let announced = 0;
    const stop = port.observe(() => {
      announced += 1;
    });
    const second = await addPage('Settings');
    const beforeDrawing = announced;

    await drawOn(second, rectangle('Toggle'));

    expect(announced).toBeGreaterThan(beforeDrawing);
    stop();
  });

  it('stops listening to every page when it is disposed', async () => {
    let announced = 0;
    const stop = port.observe(() => {
      announced += 1;
    });
    const second = await addPage('Settings');
    stop();
    const settled = announced;

    await drawOn(second, rectangle('Toggle'));
    await draw(rectangle('Hero'));

    expect(announced).toBe(settled);
  });

  it('REFUSES to move an element between pages rather than approximating one', async () => {
    // Crystal's scene graphs are per page and `@repo/workspace` has no
    // cross-page move, so the boundary declares `relocate` uncarried and the
    // reconciler cuts such an element by name. Reaching here at all is a
    // disagreement between the boundary and this port, and the port's rule is
    // that such a thing THROWS — a sync that looked correct while dropping it
    // would hide the disagreement.
    const second = await addPage('Settings');
    const hero = await draw(rectangle('Hero'));

    await expect(
      apply([{ kind: 'place', nodeId: hero.id, pageId: second, parentId: null, after: null }]),
    ).rejects.toThrow(/cross-page move/);
  });

  it('refuses creates and placements under a node that cannot contain children', async () => {
    const shape = await draw(rectangle('Shape'));
    const child = await draw(rectangle('Child'));

    await expect(
      apply([
        {
          kind: 'create',
          ref: 'ref-impossible-child',
          nodeKind: 'rect',
          pageId,
          parentId: shape.id,
          after: null,
          componentId: null,
          properties: { name: 'Impossible child', x: 0, y: 0, width: 10, height: 10 },
        },
      ]),
    ).rejects.toThrow(/cannot create "Impossible child" under "Shape"/);
    expect(graph().getChildren(shape.id)).toEqual([]);

    await expect(
      apply([{ kind: 'place', nodeId: child.id, pageId, parentId: shape.id, after: null }]),
    ).rejects.toThrow(/cannot place "Child" under "Shape"/);
    expect(graph().getNode(child.id)?.parentId).toBeNull();
  });
});

describe('a whole subtree arriving in one frame', () => {
  /** The names of a parent's children, in the order this document holds them. */
  const childNames = (parentId: string | null): readonly string[] =>
    graph()
      .getChildIds(parentId)
      .map((id) => graph().getNode(id)?.name ?? '');

  it('lands in the order the frame states, nested and at the top level', async () => {
    // Every operation names the sibling it sits after rather than a number, and
    // a subtree is the case where that anchor names a node the SAME frame is
    // creating. Resolving it against the document as the frame FOUND it answers
    // "not there" for every child and seats them all first, which delivers a
    // container's children reversed — the defect this pins, on the half of the
    // round trip that reaches a real `WorkspaceDoc`.
    const { nodes } = await apply([
      {
        kind: 'create',
        ref: 'ref-card',
        nodeKind: 'frame',
        pageId,
        parentId: null,
        after: null,
        componentId: null,
        properties: { name: 'Card', x: 0, y: 0, width: 200, height: 100 },
      },
      ...(['Title', 'Body', 'Footer'] as const).map((name, at) => ({
        kind: 'create' as const,
        ref: `ref-${name}`,
        nodeKind: 'rect',
        pageId,
        parentId: 'ref-card',
        after: at === 0 ? null : `ref-${(['Title', 'Body', 'Footer'] as const)[at - 1]!}`,
        componentId: null,
        properties: { name, x: 0, y: 0, width: 40, height: 40 },
      })),
      {
        kind: 'create',
        ref: 'ref-note',
        nodeKind: 'rect',
        pageId,
        parentId: null,
        after: 'ref-card',
        componentId: null,
        properties: { name: 'Note', x: 0, y: 0, width: 40, height: 40 },
      },
    ]);

    // One of each, and each named once.
    expect(nodes.map((created) => created.ref)).toEqual([
      'ref-card',
      'ref-Title',
      'ref-Body',
      'ref-Footer',
      'ref-note',
    ]);
    expect(childNames(null)).toEqual(['Card', 'Note']);
    const card = nodes.find((created) => created.ref === 'ref-card')!.nodeId;
    expect(childNames(card)).toEqual(['Title', 'Body', 'Footer']);
  });
});

/**
 * A key or a type that a designer on the FAR SIDE chose, arriving at the one
 * place this package's plain objects meet a real document.
 *
 * `parsePropertyBag` checks the NAMES of the properties in a bag against a
 * closed vocabulary and deliberately leaves the interior of a value alone — a
 * carried record's own keys are bounded by length and nothing else, because
 * they are a designer's words rather than the protocol's. So `__proto__`,
 * `toString` and `constructor` reach this file as ordinary keys, which is
 * correct; what was not correct was what happened next.
 *
 * Every assertion here reads the DOCUMENT back, or reads what the port would
 * report to the far side. None of them asserts that a validator ran: a guard
 * that runs and lets the wrong value through is exactly the shape this whole
 * class of defect has had, seven times.
 */
describe('a key off the prototype chain, from the far side', () => {
  /**
   * A carried value exactly as the wire delivers it.
   *
   * `JSON.parse` rather than an object literal, because the two disagree on the
   * one key this whole suite is about: a literal's bare `__proto__:` is a
   * grammar special case that sets the object's prototype, while `JSON.parse`
   * hands it over as an ordinary own property. The parser this port sits behind
   * preserves that with `Object.fromEntries`, so a literal fixture would test a
   * value the port can never actually receive.
   */
  const fromWire = (json: string): SyncPropertyValue => JSON.parse(json) as SyncPropertyValue;

  /** A set, one variant inside it, and one instance of that variant. */
  const designSystem = async (): Promise<{ set: BaseNode; variant: BaseNode; instance: BaseNode }> => {
    const set = frame('Button');
    set.components.componentSet = { defaultVariantId: '', variantAxes: [] };
    await draw(set);

    const variant = frame('Size=Large');
    variant.components.componentVariant = { coordinates: {} };
    await draw(variant, set.id);

    const instance = frame('Use');
    instance.components.instance = { componentSetId: set.id, variantId: variant.id };
    await draw(instance);

    return { set, variant, instance };
  };

  it('carries a variant coordinate whose AXIS is named `__proto__` instead of losing it', async () => {
    const { set, variant } = await designSystem();

    await apply([
      {
        kind: 'update',
        nodeId: variant.id,
        // Built by `JSON.parse` rather than written as a literal, and the
        // difference is the whole reason this key is dangerous. An object
        // literal's bare `__proto__:` is a grammar special case that SETS the
        // prototype; `JSON.parse` makes it a real own property, which is how it
        // arrives on the wire and how `Object.entries` comes to yield it.
        properties: { variantProperties: fromWire('{"__proto__": "Large", "Size": "Small"}') },
      },
    ]);

    // The write half: both axes exist on the set, under the names that arrived.
    const axes = graph().getNode(set.id)!.components.componentSet!.variantAxes;
    expect([...axes.map((axis) => axis.name)].sort()).toEqual(['Size', '__proto__']);

    // The read half, which is where the defect was: the port reports BOTH
    // coordinates back. Accumulated into a plain `{}`, `named['__proto__'] = v`
    // would have invoked `Object.prototype`'s setter — the value would have
    // left the accumulator's own keys, `Object.entries` would not have yielded
    // it, and the variant would have crossed one coordinate short with nothing
    // said. `Object.hasOwn` is asked deliberately: `in` would answer `true`
    // from the prototype and could not tell the two outcomes apart.
    const reported = read(variant.id)?.properties.variantProperties as Record<string, string>;
    expect(Object.keys(reported).sort()).toEqual(['Size', '__proto__']);
    expect(Object.hasOwn(reported, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(reported)).toBe(Object.prototype);
  });

  it("carries an instance's component property named `__proto__` instead of replacing the bag's prototype", async () => {
    const { set, instance } = await designSystem();

    await apply([
      {
        kind: 'update',
        nodeId: instance.id,
        properties: {
          componentProperties: fromWire(
            '{"__proto__": {"type": "text", "value": "hello"}, "Label": {"type": "text", "value": "ordinary"}}',
          ),
        },
      },
    ]);

    const definitions = graph().getNode(set.id)!.components.componentPropertyDefs!.definitions;
    expect([...definitions.map((definition) => definition.name)].sort()).toEqual(['Label', '__proto__']);

    // Worse than the coordinate case, because the VALUE is an object: assigning
    // it under `__proto__` genuinely replaces the accumulator's prototype, so
    // the property never crosses at all and a reconciler that never hears about
    // a property leaves it alone for ever.
    const reported = read(instance.id)?.properties.componentProperties as Record<string, unknown>;
    expect(Object.keys(reported).sort()).toEqual(['Label', '__proto__']);
    expect(Object.hasOwn(reported, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(reported)).toBe(Object.prototype);
  });

  /** Every component-property definition the set currently holds. */
  const definitionsOn = (setId: string) =>
    graph().getNode(setId)!.components.componentPropertyDefs?.definitions ?? [];

  /**
   * Apply a frame and hand back the refusal it produced, or `null` when it
   * applied.
   *
   * `rejects.toThrow` would be shorter, and it would report "promise resolved"
   * for a frame that landed — which says nothing about WHAT landed. What a
   * reader of a failing run needs to see here is the definition that was
   * committed, so the document is asserted first and the refusal second.
   */
  const refusalFrom = (operations: Parameters<typeof apply>[0]): Promise<string | null> =>
    apply(operations).then(
      () => null,
      (cause: unknown) => (cause as Error).message,
    );

  it('does not commit a component-property definition whose TYPE came off `Object.prototype`', async () => {
    const { set, instance } = await designSystem();

    const refusal = await refusalFrom([
      {
        kind: 'update',
        nodeId: instance.id,
        properties: { componentProperties: fromWire('{"Label": {"type": "__proto__", "value": "hello"}}') },
      },
    ]);

    // This is the assertion about the DOCUMENT, and `__proto__` is the type that
    // makes it a document assertion rather than a claim about a refusal.
    // `EMPTY_DEFAULT['__proto__']` answers with `Object.prototype` — an ordinary
    // OBJECT, which Yjs stores without complaint — so before the guard this
    // committed a definition of kind `"__proto__"` whose `defaultValue` was an
    // object, into a field typed `string | boolean`, in a collaborative document
    // that hands it to everyone who can open the file.
    expect(definitionsOn(set.id)).toEqual([]);
    expect(refusal).toContain('canvas sync cannot mint a component property definition of type "__proto__"');
  });

  it('refuses a `toString` type by name, rather than crashing the whole frame out of the CRDT', async () => {
    const { set, instance } = await designSystem();

    // The ticket's own example, and it behaves differently from `__proto__` in a
    // way worth pinning: `EMPTY_DEFAULT['toString']` is a native FUNCTION, and
    // Yjs refuses to serialize one — so this value never reached the document
    // even unguarded. What it did instead was fail the whole atomic with
    // `function toString() { [native code] } could not be …`, taking every other
    // operation in the frame with it. Outstanding work is re-derived on every
    // pass, so that frame came round again for as long as the pairing lived —
    // the exact shape `@repo/canvas-sync`'s README records as the failure a
    // poisoned value must not cause. The refusal is now Crystal's own sentence,
    // naming the type, before anything is written.
    const refusal = await refusalFrom([
      {
        kind: 'update',
        nodeId: instance.id,
        properties: { componentProperties: fromWire('{"Label": {"type": "toString", "value": "hello"}}') },
      },
    ]);

    expect(refusal).toContain('canvas sync cannot mint a component property definition of type "toString"');
    expect(refusal).not.toContain('[native code]');
    expect(definitionsOn(set.id)).toEqual([]);
  });

  it('refuses an ordinary unknown type the same way, so the rule is about the vocabulary and not about prototypes', async () => {
    // The contrast is the diagnostic, and it runs the opposite way from the
    // usual one. An ordinary unknown word was NOT already refused: unguarded,
    // `EMPTY_DEFAULT['slot']` is `undefined` and a definition landed in the
    // document carrying a kind Crystal has no reading for and a `defaultValue`
    // of `undefined`. Three inputs, three different wrong outcomes; one rule.
    const { set, instance } = await designSystem();

    const refusal = await refusalFrom([
      {
        kind: 'update',
        nodeId: instance.id,
        properties: { componentProperties: fromWire('{"Label": {"type": "slot", "value": "hello"}}') },
      },
    ]);

    expect(definitionsOn(set.id)).toEqual([]);
    expect(refusal).toContain('canvas sync cannot mint a component property definition of type "slot"');
  });

  it('still writes and reports an ordinary component property, so the guard did not close a door that was open', async () => {
    const { set, instance } = await designSystem();

    await apply([
      {
        kind: 'update',
        nodeId: instance.id,
        properties: {
          componentProperties: { Label: { type: 'text', value: 'Save' } } as unknown as SyncPropertyValue,
        },
      },
    ]);

    const definitions = graph().getNode(set.id)!.components.componentPropertyDefs!.definitions;
    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toMatchObject({ name: 'Label', type: 'text', defaultValue: '' });
    expect(read(instance.id)?.properties.componentProperties).toEqual({ Label: { type: 'text', value: 'Save' } });
  });
});

/**
 * A carried value whose WORD is not in the neutral vocabulary.
 *
 * `parsePropertyBag` bounds the envelope: the property NAMES against a closed
 * list, and the shape and size of what carries them. It deliberately never looks
 * inside a value, because a carried record's keys are a designer's words rather
 * than the protocol's. These two values were then cast raw where their sibling
 * `flexLayout` asserts — so nothing at all checked that `horizontal` said
 * something a constraint can say, or that a grid's `pattern` named a pattern.
 *
 * The two failed DIFFERENTLY, and it is worth recording because only one of them
 * is the defect it reads as. An unknown `layoutGrids` word committed verbatim
 * into a COLLABORATIVE document — `pattern: "banana"`, in the CRDT, read back by
 * every client that opens the file. An unknown `constraints` word did not get
 * that far: it was caught downstream by the canonical scene validator, which
 * knows nothing about a pairing and says so — `Invalid canonical scene
 * constraints component: InvalidComponentFields` — rolling back the whole atomic
 * and taking every other operation in that frame with it. Outstanding work is
 * re-derived on every pass, so that frame came round again for as long as the
 * pairing lived. One bad word, one page that never syncs again, and a sentence
 * naming neither the element nor anything a person could act on.
 *
 * Both assertions in each case matter and they are different claims. The
 * DOCUMENT one is the criterion — refused before the CRDT rather than committed
 * to it or rolled back out of it — and the sentence is what makes it a refusal
 * rather than a crash: the SDK's verifier names the reason exactly and the
 * element not at all, which is no use to somebody looking at four hundred of
 * them.
 */
describe('a word the neutral vocabulary does not have, from the far side', () => {
  const refusalFrom = (operations: Parameters<typeof apply>[0]): Promise<string | null> =>
    apply(operations).then(
      () => null,
      (cause: unknown) => (cause as Error).message,
    );

  it('refuses a constraint that is not a constraint, and writes nothing', async () => {
    const card = await draw(frame('Card'));

    const refusal = await refusalFrom([
      { kind: 'update', nodeId: card.id, properties: { constraints: { horizontal: 'banana', vertical: 'min' } } },
    ]);

    // The document. Nothing was written, so the node still answers with the
    // engine's own default rather than with a word nothing can read.
    expect(graph().getNode(card.id)?.components.constraints).toBeUndefined();
    expect(read(card.id)?.properties.constraints).toEqual({ horizontal: 'min', vertical: 'min' });
    // And the refusal names the element as well as the reason.
    expect(refusal).toContain('canvas sync will not write constraints onto "Card"');
    expect(refusal).toContain('known constraint values');
  });

  it('refuses a layout grid whose pattern or alignment is a word nothing maps', async () => {
    const card = await draw(frame('Card'));

    for (const [label, grid] of [
      ['an unknown pattern', { ...GRID, pattern: 'banana' }],
      ['an unknown alignment', { ...GRID, alignment: 'banana' }],
    ] as const) {
      const refusal = await refusalFrom([
        { kind: 'update', nodeId: card.id, properties: { layoutGrids: [grid] as unknown as SyncPropertyValue } },
      ]);

      expect(graph().getNode(card.id)?.components.layoutGrids, label).toBeUndefined();
      expect(refusal, label).toContain('canvas sync will not write layoutGrids onto "Card"');
    }
  });

  it('still writes the values that ARE in the vocabulary, so the guard closed no open door', async () => {
    const card = await draw(frame('Card'));

    await apply([
      {
        kind: 'update',
        nodeId: card.id,
        properties: {
          constraints: { horizontal: 'stretch', vertical: 'max' },
          layoutGrids: [GRID] as unknown as SyncPropertyValue,
        },
      },
    ]);

    expect(read(card.id)?.properties.constraints).toEqual({ horizontal: 'stretch', vertical: 'max' });
    expect(graph().getNode(card.id)?.components.layoutGrids?.grids).toHaveLength(1);
  });
});
