import { describe, expect, it } from 'vitest';
import { createFigmaBackend } from '../../../src/backends/figma';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { Unavailable } from '../../../src/errors';
import { nodeId } from '../../../src/ir/operation';
import { fakeBackend } from '../../_fakeBackend';
import { createFakeFigma } from './_fakeFigma';

describe('figma page snapshot', () => {
  it('reads the page by identity and placement', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.x = 12;
    rect.y = 34;
    rect.name = 'Hero';
    const ellipse = makeNode('ELLIPSE');
    page.appendChild(rect);
    page.appendChild(ellipse);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.pageId).toBe('page');
    expect(snapshot.name).toBe('Page 1');
    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes).toEqual([
      expect.objectContaining({ id: rect.id, kind: 'rect', name: 'Hero', x: 12, y: 34, parentId: null, index: 0 }),
      expect.objectContaining({ id: ellipse.id, kind: 'ellipse', parentId: null, index: 1 }),
    ]);
  });

  it('keeps page order, back-to-front', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const bottom = makeNode('RECTANGLE');
    const top = makeNode('RECTANGLE');
    page.appendChild(bottom);
    page.appendChild(top);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => node.id)).toEqual([bottom.id, top.id]);
  });

  it('reads the whole tree, parents before children', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    const child = makeNode('RECTANGLE');
    const grandchild = makeNode('ELLIPSE');
    page.appendChild(frame);
    frame.appendChild!(child);
    child.children = [grandchild];
    grandchild.parent = child;

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => [node.id, node.parentId, node.index])).toEqual([
      [frame.id, null, 0],
      [child.id, frame.id, 0],
      [grandchild.id, child.id, 0],
    ]);
    expect(snapshot.nodes[0]?.childrenIds).toEqual([child.id]);
  });

  it('carries the values a page read is FOR — fills, strokes, corner, effects, blend, text', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }] as never;
    rect.strokes = [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 1 }] as never;
    rect.strokeWeight = 3;
    rect.cornerRadius = 8;
    rect.blendMode = 'MULTIPLY';
    const text = makeNode('TEXT');
    text.characters = 'Hello';
    page.appendChild(rect);
    page.appendChild(text);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes[0]).toMatchObject({
      cornerRadius: 8,
      blendMode: 'multiply',
      fills: [expect.objectContaining({ type: 'solid' })],
      strokes: [expect.objectContaining({ width: 3, color: '#0000ff' })],
      effects: [],
    });
    expect(snapshot.nodes[1]).toMatchObject({ kind: 'text', characters: 'Hello' });
    // A rectangle has no characters, and absent means exactly that.
    expect('characters' in snapshot.nodes[0]!).toBe(false);
  });

  it('names an unmappable child instead of throwing the page away', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    const exotic = makeNode('BOOLEAN_OPERATION');
    exotic.name = 'Cutout';
    page.appendChild(rect);
    page.appendChild(exotic);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => node.id)).toEqual([rect.id]);
    expect(snapshot.dropped).toEqual([
      {
        id: exotic.id,
        hostKind: 'BOOLEAN_OPERATION',
        name: 'Cutout',
        reason: 'UnsupportedNodeKind',
        detail: expect.stringContaining('BOOLEAN_OPERATION'),
      },
    ]);
  });

  it('drops a node whose value has no neutral reading, rather than carrying it stripped', async () => {
    // A blend mode only figma has. Carrying the node without it would state
    // "this node blends normally", which is false — a different thing from
    // "this node could not be carried".
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.name = 'Glow';
    rect.blendMode = 'LINEAR_DODGE' as never;
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped).toEqual([
      { id: rect.id, hostKind: 'RECTANGLE', name: 'Glow', reason: 'UnreadableProperty', detail: expect.any(String) },
    ]);
  });

  it('takes a dropped container’s subtree with it, and names it', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const exotic = makeNode('BOOLEAN_OPERATION');
    const inside = makeNode('RECTANGLE');
    exotic.children = [inside];
    inside.parent = exotic;
    page.appendChild(exotic);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    // The child cannot be CARRIED — reporting it parented to a node the caller
    // never received would describe a document that does not exist — but it is
    // still named, or the caller never learns it lost it.
    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped.map((node) => [node.id, node.reason])).toEqual([
      [exotic.id, 'UnsupportedNodeKind'],
      [inside.id, 'UnsupportedAncestor'],
    ]);
  });

  it('reads an empty page as an empty page', async () => {
    const { figma } = createFakeFigma();
    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped).toEqual([]);
  });
});

describe('universal.readPage', () => {
  it('hands the neutral page snapshot to a reading plugin', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    page.appendChild(rect);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readPage()).resolves.toMatchObject({ pageId: 'page', nodes: [{ id: rect.id }] });
  });

  it('refuses with a typed Unavailable on a backend that cannot read a page', async () => {
    const { backend } = fakeBackend();
    const universal = createUniversal(backend);

    await expect(universal.readPage()).rejects.toBeInstanceOf(Unavailable);
  });

  it('refuses a page id that names nothing, rather than reading whatever is open', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readPage('no-such-page')).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('universal.readNodes', () => {
  it('reads only the nodes it was asked for, in the order it asked', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const first = makeNode('RECTANGLE');
    first.x = 10;
    const second = makeNode('RECTANGLE');
    second.x = 20;
    page.appendChild(first);
    page.appendChild(second);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([nodeId(second.id), nodeId(first.id)])).resolves.toMatchObject({
      nodes: [
        { id: second.id, x: 20, index: 1 },
        { id: first.id, x: 10, index: 0 },
      ],
    });
  });

  it('leaves a node that is no longer there out, rather than failing the read', async () => {
    // A change event can name a node that has since been deleted, and "it is
    // gone" is a perfectly good answer to an id list.
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    page.appendChild(rect);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([nodeId(rect.id), nodeId('never-existed')])).resolves.toMatchObject({
      nodes: [{ id: rect.id }],
      dropped: [],
    });
  });

  it('reads nothing for an empty id list', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([])).resolves.toEqual({ nodes: [], dropped: [] });
  });

  it('refuses on a backend that cannot read a page, because it is the same read', async () => {
    const { backend } = fakeBackend();
    const universal = createUniversal(backend);

    await expect(universal.readNodes([nodeId('a')])).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('edit reports the real ids of what it created', () => {
  it('names each created node against the ref the closure was handed', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    let created: ReadonlyMap<string, string> | undefined;
    const refs = await universal.edit(
      'two shapes',
      { onCreated: (map) => { created = map as ReadonlyMap<string, string>; } },
      (tx) => [tx.createRectangle({ x: 1 }).ref, tx.createEllipse({ x: 2 }).ref],
    );

    // A `ref` is a promise about a node that does not exist yet. Only after the
    // commit lands does the host have a name for it, and a caller that has to
    // tell someone else about the node needs THAT name.
    expect(created?.size).toBe(2);
    for (const ref of refs) {
      const real = created?.get(ref);
      expect(real).toBeTypeOf('string');
      expect(real).not.toBe(ref);
      await expect(universal.readNodes([nodeId(real!)])).resolves.toMatchObject({ nodes: [{ id: real }] });
    }
  });

  it('says nothing when a commit rolled back, because nothing was created', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    let called = false;
    await expect(
      universal.edit('bad blend', { onCreated: () => { called = true; } }, (tx) => {
        tx.createRectangle({ blendMode: 'not-a-mode' } as never);
      }),
    ).rejects.toBeInstanceOf(Unavailable);

    expect(called).toBe(false);
  });
});

describe('reading a page the user is not looking at', () => {
  it('reads the page it was NAMED, not whatever is open', async () => {
    // A tool watching one page while the user works on another has to keep
    // reading the page it paired with. Following the user instead would
    // silently start describing a different document.
    const { figma, page, makePage, makeNode } = createFakeFigma();
    const onScreen = makeNode('RECTANGLE');
    onScreen.name = 'Visible';
    page.appendChild(onScreen);

    const elsewhere = makePage('page-2', 'Page 2');
    const offScreen = makeNode('ELLIPSE');
    offScreen.name = 'Elsewhere';
    elsewhere.appendChild(offScreen);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readPage('page-2')).resolves.toMatchObject({
      pageId: 'page-2',
      name: 'Page 2',
      nodes: [{ name: 'Elsewhere' }],
    });
    // And the current page is still readable, unchanged.
    await expect(universal.readPage()).resolves.toMatchObject({ nodes: [{ name: 'Visible' }] });
  });
});

describe('a dropped container names its subtree', () => {
  it('reports every node under an unmappable container rather than losing them', async () => {
    // A real page is full of groups, and a group has no neutral kind. A walk
    // that stopped at the container would silently omit most of the document —
    // the caller would see a smaller page than the user does.
    const { figma, page, makeNode } = createFakeFigma();
    const group = makeNode('GROUP');
    group.name = 'Layers';
    const inside = makeNode('RECTANGLE');
    inside.name = 'Inside';
    const deeper = makeNode('ELLIPSE');
    deeper.name = 'Deeper';
    group.children = [inside];
    inside.children = [deeper];
    page.appendChild(group);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped.map((node) => [node.name, node.reason])).toEqual([
      ['Layers', 'UnsupportedNodeKind'],
      ['Inside', 'UnsupportedAncestor'],
      ['Deeper', 'UnsupportedAncestor'],
    ]);
    expect(snapshot.dropped[1]?.detail).toContain('Layers');
  });
});
