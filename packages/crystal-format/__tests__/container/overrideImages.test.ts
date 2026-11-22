import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeImageHash, encodeStoredImageRef } from '@repo/shared';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { attachTransientChildren, parseSvg } from '@repo/engine/svg-import';
import { createNode } from '@repo/engine/nodes';
import {
  applyPatch,
  collectAssets,
  diff,
  fromWorkspace,
  packWorkspaceDocument,
  parse,
  print,
  restoreAssets,
  unpack,
} from '../../src';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

async function archive(model = fromWorkspace(doc)) {
  const file = unpack(await packWorkspaceDocument(doc, model));
  if (!file.ok) throw Error(file.error);
  return file.bundle;
}

describe.each(['yjs', 'compact'] as const)(
  'override image closure on %s',
  (backend) => {
    it('saves and restores imported SVG links without fetching or requiring image bodies', async () => {
      doc = await WorkspaceTesting.open({
        workspaceId: `linked-images-${backend}`,
        backend,
        imageStore: null,
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const urls = [
        'https://example.org/art.png',
        '../media/logo.png',
        'media/logo.png',
      ];
      const { tree } = await parseSvg(
        `<svg width="100" height="100">${urls
          .map((url) => `<image href="${url}" width="10" height="10"/>`)
          .join('')}</svg>`,
      );
      graph.addNode(tree);
      attachTransientChildren(graph, tree, tree.id);
      const opened = await archive();
      expect(opened.images.size).toBe(0);
      const saved = parse(opened.text, { mode: 'strict' });
      expect(saved.ok).toBe(true);
      expect(
        [...saved.doc.nodes.values()].flatMap((node) => node.attrs.src ?? []),
      ).toEqual(urls);
      expect(restoreAssets(doc, opened, saved.doc)).toEqual([]);
      const recovery = await doc.captureRecoverySnapshot();
      expect(recovery.missingOverrideImages).toEqual([]);
      const copy = await WorkspaceDoc.createEphemeralFromSnapshot(
        recovery.snapshot,
        { imageStore: null },
      );
      try {
        expect(print(fromWorkspace(copy))).toBe(opened.text);
      } finally {
        await copy.destroy();
      }
      const paintKey = urls[0]!;
      graph.addNode(
        createNode('rect', {
          fills: {
            fills: [
              {
                paint: {
                  type: 'image',
                  imageHash: paintKey,
                  scaleMode: 'fill',
                },
                opacity: 1,
                visible: true,
              },
            ],
          },
        }),
      );
      await expect(doc.captureRecoverySnapshot()).rejects.toThrow(paintKey);
      const missing = ['blob:https://example.org/expired', 'logo.png'];
      for (const src of missing)
        graph.addNode(createNode('image', { image: { src, fit: 'fill' } }));
      const withMissing = fromWorkspace(doc);
      const packed = await archive(withMissing);
      expect(packed.images.size).toBe(0);
      expect([...restoreAssets(doc, packed, withMissing)].sort()).toEqual(
        [paintKey, ...missing].sort(),
      );
    });

    it('uses the current document body first and retained originals before a cold read', async () => {
      doc = await WorkspaceTesting.open({
        workspaceId: `visible-originals-${backend}`,
        backend,
        imageStore: null,
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const original = new Uint8Array([1]);
      const retained = new Uint8Array([2]);
      const cold = new Uint8Array([3]);
      doc.addImage('owned', original);
      for (const src of ['owned', 'displayed', 'displayed', 'cold', 'absent']) {
        graph.addNode(createNode('image', { image: { src, fit: 'fill' } }));
      }
      const visible = vi.fn((key: string) =>
        key === 'displayed' ? retained : undefined,
      );
      const load = vi
        .spyOn(doc, 'loadImage')
        .mockImplementation(async (key) => {
          if (key === 'cold') return cold;
          if (key === 'absent') return null;
          throw Error('Unexpected cold read');
        });
      const assets = await collectAssets(doc, fromWorkspace(doc), visible);
      expect(assets.images).toEqual(
        new Map([
          ['owned', original],
          ['displayed', retained],
          ['cold', cold],
        ]),
      );
      expect(visible.mock.calls.map(([key]) => key).sort()).toEqual([
        'absent',
        'cold',
        'displayed',
      ]);
      expect(load.mock.calls.map(([key]) => key).sort()).toEqual([
        'absent',
        'cold',
      ]);
    });

    it('exports every available body and preserves unavailable active and dormant overrides', async () => {
      doc = await WorkspaceTesting.open({
        workspaceId: `resource-closure-${backend}`,
        backend,
        imageStore: null,
      });
      const page = doc.getPages()[0]!;
      const overrides = [
        {
          layerPath: ['photo'],
          property: {
            kind: 'component-field',
            component: 'image',
            path: ['src'],
          },
          value: { kind: 'value', value: 'other' },
        },
      ];
      const text = `<Crystal><Page id="${page.id}"><ComponentSet id="s" axes={[]} defaultVariant="v"><Variant id="v" variant={{}}>
      <Image id="base" layer="photo" src="source"/></Variant></ComponentSet><Instance id="inst" of="v" ofSet="s" overrides={${JSON.stringify(overrides)}}/></Page></Crystal>`;
      const parsed = parse(text, { mode: 'strict' });
      if (!parsed.ok) throw Error('Invalid fixture');
      doc.addImage('source', new Uint8Array([1]));
      expect(
        (
          await applyPatch(doc, diff(fromWorkspace(doc), parsed.doc), {
            label: 'Load',
          })
        ).rejected,
      ).toEqual([]);

      await expect(doc.captureEmbeddedSnapshot()).rejects.toThrow('other');
      const packed = await archive();
      expect(packed.images).toEqual(new Map([['source', new Uint8Array([1])]]));
      expect(
        parse(packed.text, { mode: 'strict' }).doc.nodes.get('inst')?.attrs
          .overrides,
      ).toEqual(overrides);
      expect(
        (await doc.captureRecoverySnapshot()).missingOverrideImages,
      ).toEqual(['other']);
      const other = new Uint8Array([2]);
      doc.addImage('other', other);
      expect((await archive()).images).toEqual(
        new Map([
          ['source', new Uint8Array([1])],
          ['other', other],
        ]),
      );
      await doc.atomic('Delete source layer', () =>
        page.sceneGraph.removeNode('base'),
      );
      expect((await archive()).images).toEqual(new Map([['other', other]]));

      // An explicit storage marker is evidence of owned bytes, even if the layer is dormant.
      doc.ydoc
        .getMap<Uint8Array>('images')
        .set('other', encodeStoredImageRef(computeImageHash(other)));
      await expect(doc.captureRecoverySnapshot()).rejects.toThrow('other');
      expect((await archive()).images).toEqual(new Map());
      const diskError = new Error('Image storage failed');
      vi.spyOn(doc, 'loadImage').mockRejectedValueOnce(diskError);
      await expect(archive()).rejects.toBe(diskError);
    });
  },
);
