import { describe, expect, it, onTestFinished } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createInstanceNode, type BaseNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  LocalScene,
  type InstancePropertyOverride,
  type SceneGraph,
} from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { HEADER_OFFSETS } from '../../../src/render-core/generated/deltaLayoutV2';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const box = (width: number, height = 20) => ({ x: 0, y: 0, width, height });

function rect(id: string, width = 10): BaseNode {
  const node = createTestNode('rect', {
    transform: box(width),
    componentLayer: { id: componentLayerId(id) },
  });
  node.id = id;
  return node;
}

/** An instance of the component `id` showing its variant `variantId`. */
function instance(
  id: string,
  componentId: string,
  variantId: string,
  width: number,
  properties: readonly InstancePropertyOverride[] = [],
): BaseNode {
  const node = createInstanceNode({
    transform: { ...box(width), rotation: 0 },
    componentSetId: componentId,
    variantId,
  });
  node.id = id;
  node.components.componentLayer = { id: componentLayerId(id) };
  node.components.instanceOverrides = { properties: [...properties] };
  return node;
}

const override = (
  layer: string,
  component: string,
  path: readonly string[],
  value: unknown,
) =>
  ({
    layerPath: [componentLayerId(layer)],
    property: { kind: 'component-field', component, path },
    value: { kind: 'value', value },
  }) as unknown as InstancePropertyOverride;

/** A component whose variants lay their layers out in a row. */
function addComponent(
  graph: SceneGraph,
  id: string,
  variants: Readonly<Record<string, readonly BaseNode[]>>,
): void {
  const set = createTestNode('frame', {
    transform: box(200),
    componentSet: {
      defaultVariantId: Object.keys(variants)[0]!,
      variantAxes: [],
    },
  });
  set.id = id;
  graph.addNode(set, null);
  for (const [variantId, layers] of Object.entries(variants)) {
    const variant = createTestNode('frame', {
      transform: box(60),
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    variant.id = variantId;
    graph.addNode(variant, id);
    for (const layer of layers) graph.addNode(layer, variantId);
  }
}

/** One open page and one page that is not, with the painter's copy of both. */
async function design() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `foreign-definitions-${Math.random()}`,
    backend: 'yjs',
  });
  const { id: pageId, sceneGraph: page } = doc.getPages()[0]!;
  const library = doc.getPage(doc.addPage('Library'))!.sceneGraph;
  const scene = new LocalScene(page);
  const connect = () =>
    new DeltaSerializerV2(page, scene, {
      pageId,
      components: doc.componentIndex,
    });
  const wire = connect();
  const pool = new DecodedPoolV2();
  onTestFinished(async () => {
    wire.dispose();
    await doc.destroy();
  });
  /** Nodes by id, with every reference by id: two streams number them apart. */
  const held = (from: DeltaSerializerV2, mirror: DecodedPoolV2) => {
    const names = new Map<number, string>();
    for (const graph of [page, library])
      for (const id of graph.getAllNodes().keys())
        names.set(from.internedId(id)!, id);
    for (const id of scene.ghostIds()) names.set(from.internedId(id)!, id);
    const references = new Set(['id', 'parent', 'instanceVariant', 'sourceId']);
    const named = (key: string, value: unknown) =>
      key.startsWith('hash')
        ? undefined
        : key === 'scope'
          ? (value as number[]).map((id) => names.get(id))
          : references.has(key) && typeof value === 'number'
            ? (names.get(value) ?? null)
            : value;
    return mirror
      .sortedIds()
      .map((id) => {
        const layers = mirror.childrenOf(id).map((child) => names.get(child));
        return JSON.stringify([mirror.get(id), layers], named);
      })
      .sort();
  };
  return {
    doc,
    page,
    library,
    scene,
    wire,
    pool,
    open: () => applyDeltaV2ToPool(pool, wire.serializeBulk()),
    /** Send the next frame: how many records it took, and whether all of them. */
    frame: () => {
      const buffer = wire.serializeIncremental();
      applyDeltaV2ToPool(pool, buffer);
      const view = new DataView(buffer);
      return {
        records: view.getUint32(HEADER_OFFSETS.count, true),
        whole: view.getUint16(HEADER_OFFSETS.flags, true) !== 0,
      };
    },
    expectAsSentWhole: () => {
      const fresh = connect();
      const mirror = new DecodedPoolV2();
      applyDeltaV2ToPool(mirror, fresh.serializeBulk());
      expect(held(wire, pool)).toEqual(held(fresh, mirror));
      fresh.dispose();
    },
  };
}

describe('a component of another page that cannot be resolved', () => {
  const faults: Record<string, (library: SceneGraph, held: BaseNode) => void> =
    {
      'holds itself': (library) =>
        library.addNode(instance('loop', 'card', 'cardOnly', 40), 'icon'),
      'stands at no finite position': (_library, held) => {
        held.components.transform.x = Infinity;
      },
      'overrides a field this version does not know': (_library, held) => {
        held.components.instanceOverrides = {
          properties: [
            ...held.components.instanceOverrides!.properties,
            override('slot', 'transform', ['later', 'field'], 1),
          ],
        };
      },
    };
  /** `panel` shows `held`, an instance of `card`, in the variant `other` only. */
  const open = async (
    fault: string,
    shown: string,
    overrides: readonly InstancePropertyOverride[] = [],
  ) => {
    const f = await design();
    await f.doc.atomic('Create', () => {
      addComponent(f.library, 'iconSet', { icon: [rect('dot')] });
      addComponent(f.library, 'card', {
        cardOnly: [instance('slot', 'iconSet', 'icon', 60)],
        cardPlain: [rect('face')],
      });
      const held = instance('held', 'card', 'cardOnly', 40, [
        override('slot', 'instance', ['variantId'], 'icon'),
      ]);
      faults[fault]!(f.library, held);
      addComponent(f.library, 'panel', {
        plain: [rect('mark')],
        other: [held],
      });
      f.page.addNode(instance('placed', 'panel', shown, 60, overrides), null);
      f.page.addNode(rect('layer'), null);
    });
    return f;
  };

  it.each(Object.keys(faults))(
    'leaves the open page drawn when one %s',
    async (fault) => {
      const f = await open(fault, 'plain');
      f.open();
      const held = (id: string) => f.pool.get(f.wire.internedId(id)!);
      expect(held('placed')?.instanceVariant).toBe(f.wire.internedId('plain'));
      expect(held('mark')?.parent).toBe(f.wire.internedId('plain'));
      expect(held('held')?.instanceOverrides ?? null).toBeNull();
      await f.doc.atomic('Move', () =>
        f.page.updateComponent('layer', 'transform', { x: 5 }),
      );
      expect(f.frame()).toEqual({ records: 1, whole: false });
      expect(held('layer')?.x).toBe(5);
    },
  );

  it.each(['holds itself', 'overrides a field this version does not know'])(
    'draws an instance that replaces one that %s',
    async (fault) => {
      const f = await open(fault, 'other', [
        override('held', 'instance', ['variantId'], 'cardPlain'),
      ]);
      f.open();
      const placed = f.pool.get(f.wire.internedId('placed')!)!;
      expect(placed.instanceOverrides?.records).toContainEqual(
        expect.objectContaining({
          sourceId: f.wire.internedId('held'),
          instanceVariant: f.wire.internedId('cardPlain'),
        }),
      );
    },
  );

  it('draws what an instance swaps in once that component is mended', async () => {
    const f = await design();
    const toIcon = (layer: string) => [
      override(layer, 'instance', ['componentSetId'], 'iconSet'),
      override(layer, 'instance', ['variantId'], 'icon'),
    ];
    await f.doc.atomic('Create', () => {
      addComponent(f.library, 'iconSet', { icon: [rect('dot')] });
      addComponent(f.library, 'plainSet', { plainIcon: [rect('mark')] });
      addComponent(f.library, 'card', {
        cardOnly: [instance('slot', 'plainSet', 'plainIcon', 60)],
      });
      addComponent(f.library, 'panel', {
        plain: [rect('face')],
        other: [instance('held', 'card', 'cardOnly', 40, toIcon('slot'))],
      });
      f.page.addNode(instance('placed', 'panel', 'plain', 60), null);
    });
    f.open();
    const held = () => f.pool.get(f.wire.internedId('held')!);
    await f.doc.atomic('Break', () =>
      f.library.addNode(
        instance('loop', 'card', 'cardOnly', 40, toIcon('slot')),
        'icon',
      ),
    );
    f.frame();
    expect(held()?.instanceOverrides ?? null).toBeNull();
    await f.doc.atomic('Mend', () => f.library.removeNode('loop'));
    f.frame();
    expect(held()?.instanceOverrides?.records).toContainEqual(
      expect.objectContaining({ instanceVariant: f.wire.internedId('icon')! }),
    );
    f.expectAsSentWhole();
  });

  it('still refuses the page that shows one', async () => {
    const f = await open('holds itself', 'other');
    expect(f.open).toThrow('layout projection failed');
  });
});

describe('a component of another page during a preview', () => {
  /** `bar`, on the other page, holds an instance of the page's own `chip`. */
  const open = async () => {
    const f = await design();
    await f.doc.atomic('Create', () => {
      addComponent(f.page, 'chip', { chipOnly: [rect('dot'), rect('tail')] });
      addComponent(f.library, 'extra', { extraOnly: [rect('spark')] });
      addComponent(f.library, 'bar', {
        barOnly: [instance('inner', 'chip', 'chipOnly', 90), rect('edge')],
      });
      addComponent(f.page, 'tray', {
        trayOnly: [instance('resting', 'bar', 'barOnly', 100)],
      });
      f.page.addNode(instance('placed', 'bar', 'barOnly', 120), null);
      for (let i = 0; i < 40; i++) f.page.addNode(rect(`layer${i}`), null);
    });
    f.open();
    f.scene
      .forOwner('drag')
      .replaceOverride('layer0', { transform: { ...box(10), x: 30 } });
    f.frame();
    return f;
  };
  type Design = Awaited<ReturnType<typeof open>>;
  const widen = (graph: SceneGraph, id: string) =>
    graph.updateComponent(id, 'transform', { width: 25 });

  it.each([
    ['a component it holds', (f: Design) => widen(f.page, 'dot')],
    ['a layer of its own', (f: Design) => widen(f.library, 'edge')],
    [
      'a component added to it',
      (f: Design) =>
        f.library.addNode(
          instance('added', 'extra', 'extraOnly', 30),
          'barOnly',
        ),
    ],
  ])('sends %s, not the page', async (_edit, edit) => {
    const f = await open();
    await f.doc.atomic('Edit', () => edit(f));
    const sent = f.frame();
    expect(sent.whole).toBe(false);
    expect(sent.records).toBeLessThan(20);
    f.expectAsSentWhole();

    await f.doc.atomic('Edit', () => widen(f.page, 'tail'));
    f.scene.forOwner('drag').clear();
    expect(f.frame().whole).toBe(false);
    f.expectAsSentWhole();
  });

  it.each([
    ['it', instance('copy', 'bar', 'barOnly', 150)],
    ['a component that holds it', instance('copy', 'tray', 'trayOnly', 150)],
  ])('lays out again a preview of %s', async (_shown, copy) => {
    const f = await open();
    f.scene.forOwner('drag').addGhost(copy, null, 'zz');
    f.frame();
    await f.doc.atomic('Edit', () => widen(f.library, 'edge'));
    f.frame();
    f.expectAsSentWhole();
  });

  it.each([
    [
      'is moved below another',
      (f: Design) => f.library.moveNode('edge', 'barOnly', 0),
    ],
    [
      'is added below another',
      (f: Design) => f.library.addNode(rect('base'), 'barOnly', 0),
    ],
    [
      'moves out of another',
      (f: Design) => f.library.moveNode('deep', 'barOnly', 0),
    ],
  ])('keeps the order of its layers when one %s', async (_edit, edit) => {
    const f = await open();
    await f.doc.atomic('Edit', () => {
      const group = createTestNode('frame', { transform: box(20) });
      group.id = 'group';
      f.library.addNode(group, 'barOnly');
      f.library.addNode(rect('deep'), 'group');
    });
    f.frame();
    f.expectAsSentWhole();

    await f.doc.atomic('Edit', () => edit(f));
    expect(f.frame().whole).toBe(false);
    f.expectAsSentWhole();

    f.scene.forOwner('drag').clear();
    f.frame();
    await f.doc.atomic('Edit', () => f.library.moveNode('group', 'barOnly', 0));
    expect(f.frame().whole).toBe(false);
    f.expectAsSentWhole();
  });

  it('draws nothing in place of one that left', async () => {
    const f = await open();
    await f.doc.atomic('Delete', () => f.library.removeNode('bar'));
    f.frame();
    f.expectAsSentWhole();
  });
});

describe('a layer that changes the component it is in', () => {
  /** `card` and `bar`, on the other page, are shown in the order `shown`. */
  const open = async (shown: readonly string[], preview: boolean) => {
    const f = await design();
    await f.doc.atomic('Create', () => {
      addComponent(f.library, 'iconSet', { icon: [rect('dot')] });
      addComponent(f.library, 'card', { cardOnly: [rect('face')] });
      addComponent(f.library, 'bar', { barOnly: [rect('edge')] });
      const group = createTestNode('frame', { transform: box(30) });
      group.id = 'group';
      f.library.addNode(group, 'cardOnly');
      f.library.addNode(instance('held', 'iconSet', 'icon', 30), 'group');
      for (const id of shown)
        f.page.addNode(instance(`${id}1`, id, `${id}Only`, 60), null);
      f.page.addNode(rect('layer'), null);
    });
    f.open();
    if (preview)
      f.scene
        .forOwner('drag')
        .replaceOverride('layer', { transform: { ...box(10), x: 30 } });
    f.frame();
    return f;
  };
  const orders = [
    ['card', 'bar'],
    ['bar', 'card'],
  ];
  const cases = orders.flatMap((shown) =>
    [false, true].map((preview) => ({ shown, preview })),
  );

  it.each(
    cases.flatMap((each) => [
      { ...each, moved: 'group', index: 0 },
      { ...each, moved: 'group', index: undefined },
      { ...each, moved: 'held', index: 0 },
      { ...each, moved: 'held', index: undefined },
    ]),
  )(
    'stays drawn there and back: $moved to $index, $shown, preview $preview',
    async ({ shown, preview, moved, index }) => {
      const f = await open(shown, preview);
      // The only use of the icon goes with it, so its definition has to stay.
      for (const home of ['barOnly', 'cardOnly', 'barOnly', 'cardOnly']) {
        await f.doc.atomic('Move', () =>
          f.library.moveNode(moved, home, index),
        );
        expect(f.frame().whole).toBe(false);
        f.expectAsSentWhole();
      }
    },
  );

  it.each(cases)(
    'stays drawn by way of the open page: $shown, preview $preview',
    async ({ shown, preview }) => {
      const f = await open(shown, preview);
      for (const home of ['barOnly', 'cardOnly']) {
        await f.doc.atomic('Move', () =>
          f.page.transferSubtreeFrom(f.library, 'group', null, 0),
        );
        f.frame();
        f.expectAsSentWhole();
        await f.doc.atomic('Move', () =>
          f.library.transferSubtreeFrom(f.page, 'group', home, 0),
        );
        f.frame();
        f.expectAsSentWhole();
      }
    },
  );

  it('stays drawn when the component it left is gone and comes back', async () => {
    const f = await open(['card', 'bar'], false);
    await f.doc.atomic('Move', () => {
      f.page.transferSubtreeFrom(f.library, 'group', null, 0);
      f.page.transferSubtreeFrom(f.library, 'card', null, 0);
    });
    f.frame();
    f.expectAsSentWhole();
    await f.doc.atomic('Move', () =>
      f.library.transferSubtreeFrom(f.page, 'card', null, 0),
    );
    f.frame();
    f.expectAsSentWhole();
  });
});

describe('a component that leaves the open page', () => {
  type Design = Awaited<ReturnType<typeof design>>;
  /** What the open page shows `card` through, each with its face drawn. */
  const users: Record<string, (f: Design) => void> = {
    'an instance': (f) =>
      f.page.addNode(instance('placed', 'card', 'cardOnly', 60), null),
    'instances of two variants': (f) => {
      f.page.addNode(instance('placed', 'card', 'cardOnly', 60), null);
      f.page.addNode(instance('second', 'card', 'cardOther', 60), null);
    },
    'a component that holds it': (f) => {
      addComponent(f.library, 'panel', {
        panelOnly: [instance('slot', 'card', 'cardOnly', 60)],
      });
      f.page.addNode(instance('placed', 'panel', 'panelOnly', 60), null);
    },
    'a swap to it': (f) => {
      addComponent(f.library, 'plain', { plainOnly: [rect('mark')] });
      addComponent(f.library, 'panel', {
        panelOnly: [instance('slot', 'plain', 'plainOnly', 60)],
      });
      f.page.addNode(
        instance('placed', 'panel', 'panelOnly', 60, [
          override('slot', 'instance', ['componentSetId'], 'card'),
          override('slot', 'instance', ['variantId'], 'cardOnly'),
        ]),
        null,
      );
    },
  };
  const cases = Object.keys(users).flatMap((shown) =>
    [false, true].map((preview) => ({ shown, preview })),
  );

  it.each(cases)(
    'stays drawn in $shown, preview $preview',
    async ({ shown, preview }) => {
      const f = await design();
      await f.doc.atomic('Create', () => {
        addComponent(f.page, 'card', {
          cardOnly: [rect('face')],
          cardOther: [rect('back')],
        });
        users[shown]!(f);
        f.page.addNode(rect('layer'), null);
      });
      f.open();
      if (preview)
        f.scene
          .forOwner('drag')
          .replaceOverride('layer', { transform: { ...box(10), x: 30 } });
      f.frame();
      const step = async (change: () => Promise<unknown>) => {
        await change();
        f.frame();
        expect(f.pool.get(f.wire.internedId('face')!)).toBeDefined();
        f.expectAsSentWhole();
      };
      const move = (to: SceneGraph, from: SceneGraph) =>
        step(() =>
          f.doc.atomic('Move', () =>
            to.transferSubtreeFrom(from, 'card', null, 0),
          ),
        );
      await move(f.library, f.page);
      await step(() =>
        f.doc.atomic('Edit', () =>
          f.library.updateComponent('face', 'appearance', { opacity: 0.5 }),
        ),
      );
      await move(f.page, f.library);
      // The page is sent whole again, as after a visit to another page.
      f.open();
      await move(f.library, f.page);
      for (let i = 0; i < 2; i++) {
        await step(() => f.doc.undo.undoAsync());
        await step(() => f.doc.undo.redoAsync());
      }
    },
  );
});
