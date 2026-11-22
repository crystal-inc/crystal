import { redPixelPng } from '@repo/engine/testing';
import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { fromWorkspace, packWorkspaceDocument, parse, unpack } from '../../src';

it('embeds a resolved linked image without changing unrelated strings or taking another image’s key', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'portable-images',
    imageStore: null,
  });
  const url = 'https://images.example.test/a.png';
  const bytes = redPixelPng();
  const occupied = computeImageHash(bytes);
  try {
    const graph = doc.getPages()[0]!.sceneGraph;
    const photo = createNode('image', { image: { src: url, fit: 'fill' } });
    photo.name = url;
    graph.addNode(photo);
    const painted = createNode('rect', {
      fills: {
        fills: [
          {
            paint: { type: 'image', imageHash: url, scaleMode: 'fill' },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    graph.addNode(painted);
    graph.addNode(
      createNode('image', { image: { src: occupied, fit: 'fill' } }),
    );
    doc.addImage(url, bytes);
    const model = fromWorkspace(doc);
    const file = unpack(await packWorkspaceDocument(doc, model));
    if (!file.ok) throw Error(file.error);
    const saved = parse(file.bundle.text, { mode: 'strict' }).doc;
    const attrs = saved.nodes.get(photo.id)!.attrs;
    expect(attrs.name).toBe(url);
    const savedPaints = saved.nodes.get(painted.id)?.attrs.fill;
    expect(Array.isArray(savedPaints) && savedPaints[0]?.paint.imageHash).toBe(
      attrs.src,
    );
    expect(model.nodes.get(photo.id)!.attrs.src).toBe(url);
    expect(attrs.src).not.toBe(occupied);
    expect(file.bundle.images.get(String(attrs.src))).toEqual(bytes);
    expect(file.bundle.images.has(occupied)).toBe(false);
  } finally {
    await doc.destroy();
  }
});
