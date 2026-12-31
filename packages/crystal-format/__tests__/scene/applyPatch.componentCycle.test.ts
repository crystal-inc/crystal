/** An agent's patch cannot make a component show itself, whichever attribute would. */
import { afterEach, describe, expect, it } from 'vitest';
import { componentLayerId } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CrystalPatchOp } from '../../src/diff/patch';
import { applyPatch } from '../../src/scene/applyPatch';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

/** Card holds Icon in a slot, Board holds Card, Tag holds nothing; `placed` is a Card. */
async function open(backend: 'yjs' | 'compact', swapDefault = 'icon') {
  const workspaceId = `component-cycle-${docs.length}-${Math.random()}`;
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({ workspaceId })
      : await WorkspaceTesting.open({ workspaceId });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await doc.atomic('Seed', () => {
    for (const id of ['icon', 'tag', 'card', 'board']) {
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
        ...(id === 'card'
          ? {
              componentPropertyDefs: {
                definitions: [
                  {
                    id: 'slot',
                    name: 'Slot',
                    type: 'instanceSwap',
                    defaultValue: swapDefault,
                  },
                ],
              },
            }
          : {}),
      });
      set.id = id;
      graph.addNode(set);
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = `${id}-v`;
      graph.addNode(variant, id);
    }
    for (const [id, of, parent] of [
      ['icon-in-card', 'icon', 'card-v'],
      ['card-in-board', 'card', 'board-v'],
      ['placed', 'card', null],
    ] as const) {
      const instance = createTestNode('frame', {
        instance: { componentSetId: of, variantId: `${of}-v` },
        instanceOverrides: { properties: [] },
        ...(parent ? { componentLayer: { id: componentLayerId(id) } } : {}),
      });
      instance.id = id;
      graph.addNode(instance, parent);
    }
  });
  return { doc, graph, pageId: page.id };
}

const set = (
  id: string,
  attrs: Extract<CrystalPatchOp, { op: 'set' }>['attrs'],
): CrystalPatchOp => ({ op: 'set', id, attrs, unset: [] });

const agent = (doc: WorkspaceDoc, patch: CrystalPatchOp[]) =>
  applyPatch(doc, patch, { label: 'Agent', authority: { kind: 'agent' } });

const swapDefault = (defaultValue: string) => ({
  propDefs: [{ id: 'slot', name: 'Slot', type: 'instanceSwap', defaultValue }],
});
const slotOverride = (value: string) => ({
  overrides: [
    {
      layerPath: ['icon-in-card'],
      property: {
        kind: 'component-field',
        component: 'instance',
        path: ['componentSetId'],
      },
      value: { kind: 'value', value },
    },
  ],
});

describe.each(['yjs', 'compact'] as const)('applyPatch, %s', (backend) => {
  it.each<[string, (target: string) => CrystalPatchOp]>([
    [
      'the source of a layer',
      (id) => set('icon-in-card', { ofSet: id, of: `${id}-v` }),
    ],
    ['the default of a swap property', (id) => set('card', swapDefault(id))],
    [
      'the value of a swap property',
      (id) => set('placed', { props: { slot: id } }),
    ],
    ['the swap of a slot', (id) => set('placed', slotOverride(id))],
  ])('refuses a component inside itself as %s', async (_, op) => {
    const { doc, graph } = await open(backend);
    for (const target of ['card', 'board']) {
      const id = (op(target) as { id: string }).id;
      const before = JSON.stringify(graph.getNode(id));
      const { rejected } = await agent(doc, [op(target)]);
      expect(rejected.map(({ reason }) => reason)).toEqual([
        'cannot-accept-child',
      ]);
      expect(JSON.stringify(graph.getNode(id))).toBe(before);
    }
    expect((await agent(doc, [op('tag')])).rejected).toEqual([]);
  });

  it('refuses binding a slot to a property whose default holds the component', async () => {
    const { doc, graph } = await open(backend, 'board');
    const { rejected } = await agent(doc, [
      set('icon-in-card', { propRefs: { mainComponent: 'slot' } }),
    ]);
    expect(rejected).toHaveLength(1);
    expect(
      graph.getNode('icon-in-card')?.components.componentPropertyRefs,
    ).toBeUndefined();
  });

  it('refuses a new instance whose slot shows the component it is in', async () => {
    const { doc, graph, pageId } = await open(backend);
    const add = (id: string, parentId: string | null, slot: string) =>
      ({
        op: 'add',
        index: 0,
        node: {
          id,
          type: 'frame',
          pageId,
          parentId,
          attrs: {
            name: id,
            x: 0,
            y: 0,
            w: 10,
            h: 10,
            ofSet: 'card',
            of: 'card-v',
            props: { slot },
          },
          text: null,
        },
      }) satisfies CrystalPatchOp;
    const { rejected } = await agent(doc, [
      add('in-tag', 'tag-v', 'tag'),
      add('on-page', null, 'board'),
      add('fine', 'tag-v', 'icon'),
    ]);
    expect(rejected.map(({ op }) => op.op === 'add' && op.node.id)).toEqual([
      'in-tag',
      'on-page',
    ]);
    expect(graph.getNode('fine')).toBeDefined();
  });
});

it('keeps a node of a file that already holds a cycle editable', async () => {
  const { doc, graph } = await open('yjs');
  await doc.atomic('Cycle', () =>
    graph.updateComponent('icon-in-card', 'instance', {
      componentSetId: 'card',
      variantId: 'card-v',
    }),
  );
  const { rejected } = await agent(doc, [
    set('icon-in-card', { props: { other: 'text' } }),
  ]);
  expect(rejected).toEqual([]);
});
