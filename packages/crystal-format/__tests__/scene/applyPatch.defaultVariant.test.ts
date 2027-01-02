/** An agent's patch that takes a variant out of a component leaves it whole. */
import { afterEach, describe, expect, it } from 'vitest';
import { variantAxisId } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CrystalPatch } from '../../src/diff/patch';
import { applyPatch, type ApplyAuthority } from '../../src/scene/applyPatch';

const STATE = variantAxisId('state');

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

/** Button has the variants Default (its default), Hover and Pressed. */
async function open(backend: 'yjs' | 'compact') {
  const workspaceId = `default-variant-${docs.length}-${Math.random()}`;
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({ workspaceId })
      : await WorkspaceTesting.open({ workspaceId });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await doc.atomic('Seed', () => {
    graph.addNode({
      ...createTestNode('frame', {
        componentSet: {
          defaultVariantId: 'default',
          variantAxes: [
            {
              id: STATE,
              name: 'State',
              values: ['Default', 'Hover', 'Pressed'],
              defaultValue: 'Default',
            },
          ],
        },
      }),
      id: 'button',
    });
    for (const [id, state] of [
      ['default', 'Default'],
      ['hover', 'Hover'],
      ['pressed', 'Pressed'],
    ] as const)
      graph.addNode(
        {
          ...createTestNode('frame', {
            componentVariant: { coordinates: { [STATE]: state } },
          }),
          id,
        },
        'button',
      );
  });
  return {
    doc,
    apply: (patch: CrystalPatch, authority: ApplyAuthority) =>
      applyPatch(doc, patch, { label: 'Patch', authority }),
    button: () => graph.getNode('button')?.components.componentSet,
  };
}

const AGENT: ApplyAuthority = { kind: 'agent' };

/** Every way a patch takes the default variant out of Button. */
const LOSES_DEFAULT: [string, (pageId: string) => CrystalPatch][] = [
  ['removed', () => [{ op: 'remove', id: 'default' }]],
  [
    'moved out',
    (pageId) => [
      { op: 'move', id: 'default', pageId, parentId: null, index: 0 },
    ],
  ],
  [
    'made an ordinary layer',
    () => [{ op: 'set', id: 'default', attrs: {}, unset: ['variant'] }],
  ],
];

describe.each(['yjs', 'compact'] as const)(
  'a patch that takes a variant out of a component (%s)',
  (backend) => {
    it.each(LOSES_DEFAULT)(
      'has another default once it is %s',
      async (_, patch) => {
        const { doc, apply, button } = await open(backend);
        const before = button();

        const result = await apply(patch(doc.getPages()[0]!.id), AGENT);

        expect(result).toMatchObject({ applied: 1, rejected: [] });
        expect(button()).toEqual({
          defaultVariantId: 'hover',
          variantAxes: [
            {
              id: STATE,
              name: 'State',
              values: ['Hover', 'Pressed'],
              defaultValue: 'Hover',
            },
          ],
        });

        await doc.undo.undoAsync();
        expect(button()).toEqual(before);
      },
    );

    it('keeps the default the same patch names', async () => {
      const { apply, button } = await open(backend);

      await apply(
        [
          { op: 'remove', id: 'default' },
          {
            op: 'set',
            id: 'button',
            attrs: { defaultVariant: 'pressed' },
            unset: [],
          },
        ],
        AGENT,
      );

      expect(button()).toMatchObject({
        defaultVariantId: 'pressed',
        variantAxes: [{ defaultValue: 'Pressed' }],
      });
    });

    it('keeps what a variant says about a property the component does not have', async () => {
      const { doc, apply, button } = await open(backend);
      const variant = { State: 'Hover' };
      await apply(
        [{ op: 'set', id: 'hover', attrs: { variant }, unset: [] }],
        AGENT,
      );

      await apply([{ op: 'remove', id: 'pressed' }], AGENT);

      const graph = doc.getPages()[0]!.sceneGraph;
      expect(
        graph.getNode('hover')?.components.componentVariant?.coordinates,
      ).toMatchObject(variant);
      expect(button()?.variantAxes).toMatchObject([{ values: ['Default'] }]);
    });

    it('lists the values of the variants that stay as text', async () => {
      const { doc, apply, button } = await open(backend);
      const variant = { [STATE]: true } as never;
      await apply(
        [{ op: 'set', id: 'hover', attrs: { variant }, unset: [] }],
        AGENT,
      );

      await apply([{ op: 'remove', id: 'pressed' }], AGENT);

      expect(button()?.variantAxes).toMatchObject([
        { values: ['Default', 'true'], defaultValue: 'Default' },
      ]);
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('hover')?.components
          .componentVariant?.coordinates,
      ).toEqual({ [STATE]: 'true' });
    });

    it('says as text what a component said in booleans', async () => {
      const { apply, button } = await open(backend);
      const axes = button()!.variantAxes.map((axis) => ({
        ...axis,
        values: [false, true],
        defaultValue: false,
      }));
      await apply(
        [
          { op: 'set', id: 'button', attrs: { axes }, unset: [] },
          ...['default', 'hover'].map((id, index) => ({
            op: 'set' as const,
            id,
            attrs: { variant: { [STATE]: index === 1 } },
            unset: [],
          })),
        ],
        AGENT,
      );

      await apply([{ op: 'remove', id: 'pressed' }], AGENT);

      expect(button()?.variantAxes).toMatchObject([
        { values: ['false', 'true'], defaultValue: 'false' },
      ]);
    });

    it('gives axes that say no values those of the variants that stay', async () => {
      const { doc, apply, button } = await open(backend);
      const axes = [{ id: 'state', name: 'State', options: ['Default'] }];
      const broken = await apply(
        [{ op: 'set', id: 'button', attrs: { axes }, unset: [] }],
        AGENT,
      );
      expect(broken.rejected).toEqual([]);

      const result = await apply(
        [
          { op: 'set', id: 'hover', attrs: { name: 'Over' }, unset: [] },
          { op: 'remove', id: 'default' },
        ],
        AGENT,
      );

      expect(result).toMatchObject({ applied: 2, rejected: [] });
      const graph = doc.getPages()[0]!.sceneGraph;
      expect(graph.getNode('hover')?.name).toBe('Over');
      expect(graph.getNode('hover')?.components.componentVariant).toEqual({
        coordinates: { [STATE]: 'Hover' },
      });
      expect(button()).toEqual({
        defaultVariantId: 'hover',
        variantAxes: [
          { ...axes[0], values: ['Hover', 'Pressed'], defaultValue: 'Hover' },
        ],
      });
    });

    it('repairs the component around a variant it may only write inside', async () => {
      const { apply, button } = await open(backend);

      const result = await apply(
        [{ op: 'set', id: 'default', attrs: {}, unset: ['variant'] }],
        { kind: 'agent', scopeRootIds: ['default'] },
      );

      expect(result.rejected).toEqual([]);
      expect(button()?.defaultVariantId).toBe('hover');
    });

    it('removes a component with all its variants', async () => {
      const { apply, button } = await open(backend);

      const result = await apply([{ op: 'remove', id: 'button' }], AGENT);

      expect(result.rejected).toEqual([]);
      expect(button()).toBeUndefined();
    });

    it.each(LOSES_DEFAULT)(
      'of a user is written exactly: %s',
      async (_, patch) => {
        const { doc, apply, button } = await open(backend);
        const before = button();

        await apply(patch(doc.getPages()[0]!.id), { kind: 'user' });

        expect(button()).toEqual(before);
      },
    );
  },
);
