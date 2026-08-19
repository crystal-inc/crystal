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
      expect.objectContaining({ id: rect.id, kind: 'rect', name: 'Hero', x: 12, y: 34 }),
      expect.objectContaining({ id: ellipse.id, kind: 'ellipse' }),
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

  it('names an unmappable child instead of throwing the page away', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    const exotic = makeNode('BOOLEAN_OPERATION');
    exotic.name = 'Cutout';
    page.appendChild(rect);
    page.appendChild(exotic);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => node.id)).toEqual([rect.id]);
    expect(snapshot.dropped).toEqual([{ id: exotic.id, hostKind: 'BOOLEAN_OPERATION', name: 'Cutout' }]);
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

    await expect(universal.readNodes([nodeId(second.id), nodeId(first.id)])).resolves.toMatchObject([
      { id: second.id, x: 20 },
      { id: first.id, x: 10 },
    ]);
  });

  it('leaves a node that is no longer there out, rather than failing the read', async () => {
    // A change event can name a node that has since been deleted, and "it is
    // gone" is a perfectly good answer to an id list.
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    page.appendChild(rect);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([nodeId(rect.id), nodeId('never-existed')])).resolves.toMatchObject([
      { id: rect.id },
    ]);
  });

  it('reads nothing for an empty id list', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([])).resolves.toEqual([]);
  });
});
