import { redPixelPng } from '@repo/engine/testing';
import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { fromWorkspace, packWorkspaceDocument, parse, unpack } from '../../src';

it.each(['missing', 'different', 'identical'] as const)(
  'embeds a linked image when the document image under its digest is %s',
  async (stored) => {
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
      const otherBytes = bytes.slice();
      otherBytes[0] = 0;
      if (stored !== 'missing')
        doc.addImage(occupied, stored === 'identical' ? bytes : otherBytes);
      const model = fromWorkspace(doc);
      const file = unpack(
        await packWorkspaceDocument(doc, model, (key) =>
          key === url ? bytes : undefined,
        ),
      );
      if (!file.ok) throw Error(file.error);
      const saved = parse(file.bundle.text, { mode: 'strict' }).doc;
      const attrs = saved.nodes.get(photo.id)!.attrs;
      expect(attrs.name).toBe(url);
      const savedPaints = saved.nodes.get(painted.id)?.attrs.fill;
      expect(
        Array.isArray(savedPaints) && savedPaints[0]?.paint.imageHash,
      ).toBe(attrs.src);
      expect(model.nodes.get(photo.id)!.attrs.src).toBe(url);
      if (stored === 'identical') {
        expect(attrs.src).toBe(occupied);
        expect(file.bundle.images.size).toBe(1);
      } else {
        expect(attrs.src).not.toBe(occupied);
        expect(file.bundle.images.get(occupied)).toEqual(
          stored === 'missing' ? undefined : otherBytes,
        );
      }
      expect(file.bundle.images.get(String(attrs.src))).toEqual(bytes);
    } finally {
      await doc.destroy();
    }
  },
);
