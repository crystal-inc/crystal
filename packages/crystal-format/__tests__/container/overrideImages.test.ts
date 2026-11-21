import { afterEach, describe, expect, it } from 'vitest';
import { computeImageHash, encodeStoredImageRef } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  applyPatch,
  collectAssets,
  diff,
  fromWorkspace,
  pack,
  parse,
  print,
  unpack,
} from '../../src';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

describe.each(['yjs', 'compact'] as const)(
  'override image closure on %s',
  (backend) => {
    it('keeps available dormant bodies and requires missing active or explicitly stored bodies', async () => {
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
      await expect(collectAssets(doc, fromWorkspace(doc))).rejects.toThrow(
        'other',
      );
      expect(
        (await doc.captureRecoverySnapshot()).missingOverrideImages,
      ).toEqual(['other']);
      const other = new Uint8Array([2]);
      doc.addImage('other', other);
      async function archive() {
        const model = fromWorkspace(doc);
        const result = unpack(
          pack({ text: print(model), ...(await collectAssets(doc, model)) }),
        );
        if (!result.ok) throw Error(result.error);
        return result.bundle.images;
      }
      expect(await archive()).toEqual(
        new Map([
          ['source', new Uint8Array([1])],
          ['other', other],
        ]),
      );
      await doc.atomic('Delete source layer', () =>
        page.sceneGraph.removeNode('base'),
      );
      expect(await archive()).toEqual(new Map([['other', other]]));

      // An explicit storage marker is evidence of owned bytes, even if the layer is dormant.
      doc.ydoc
        .getMap<Uint8Array>('images')
        .set('other', encodeStoredImageRef(computeImageHash(other)));
      await expect(doc.captureRecoverySnapshot()).rejects.toThrow('other');
      await expect(archive()).rejects.toThrow('other');
    });
  },
);
