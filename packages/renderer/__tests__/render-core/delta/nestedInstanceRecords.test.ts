import { fc, it as prop } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { InstancePropertyOverride } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics';
import { overrideProvider } from './_instanceTextDesign';
import { paintedOccurrence } from './_paintedOccurrence';
import { FILL_RULES } from '../../../src/render-core/generated/deltaLayoutV2';
import {
  field,
  fill,
  instanceOverride,
  nestedInstanceScene,
  paintedLayers,
  sentPool,
  shownLayers,
  type NestedInstanceScene,
} from './_nestedInstanceScene';

const transform = (name: 'x' | 'y' | 'width' | 'height') =>
  field('transform', name);
const opacity = field('appearance', 'opacity');
const variant = field('instance', 'variantId');
const label = field('componentProperties', 'values', 'label');

function expectPaintedAsShown(scene: NestedInstanceScene): void {
  expect(paintedLayers(scene, sentPool(scene))).toEqual(shownLayers(scene));
}

const shownAt = (scene: NestedInstanceScene, ...ids: string[]) => {
  const painted = paintedLayers(scene, sentPool(scene));
  const path = ids.map((id) => scene.serializer.internedId(id)).join('/');
  return painted.find((layer) => layer.path === path);
};
const widest = (layer: ReturnType<typeof shownAt>) =>
  Math.max(...layer!.outline!.contour!.flat().map(([x]) => x!));
const LEAF = ['root', 'boardVariant', 'card', 'cardVariant', 'leaf'];

describe('records of instances nested in an instance', () => {
  it('applies the outer appearance once on show, reset and show again across pages', () => {
    const scene = nestedInstanceScene({
      card: 'cards',
      board: 'boards',
      leaf: 'leaves',
    });
    const visible = field('appearance', 'visible');
    const variantGraph = scene.graphOf('leafVariant');
    variantGraph.updateComponent('leafVariant', 'appearance', {
      ...variantGraph.getNode('leafVariant')!.components.appearance,
      opacity: 0.25,
    });
    scene.keep('leaf', [
      instanceOverride('', visible, false),
      instanceOverride('', opacity, 0.5),
    ]);
    const pool = sentPool(scene);
    const id = (name: string) => scene.serializer.internedId(name)!;
    for (const show of [true, false, true]) {
      scene.keep(
        'root',
        show
          ? [
              instanceOverride('card/leaf', visible, true),
              instanceOverride('card/leaf', opacity, 0.75),
            ]
          : [],
      );
      sentPool(scene, pool, scene.edited('root'));
      for (const sent of [pool, sentPool(scene)]) {
        const walk = paintedOccurrence(sent, id('root'));
        expect(walk.find((layer) => layer.id === id('dot'))?.visible).toBe(
          show,
        );
        expect(walk.find((layer) => layer.id === id('leaf'))?.opacity).toBe(
          show ? 0.75 : 0.5,
        );
        expect(
          walk.find((layer) => layer.id === id('leafVariant'))?.opacity,
        ).toBe(0.25);
        expect(paintedLayers(scene, sent)).toEqual(shownLayers(scene));
      }
    }
  });

  it('lays out the next sibling using the same instance visibility it paints', () => {
    const scene = nestedInstanceScene();
    const { graph, serializer } = scene;
    const row = createTestNode('frame', {
      transform: { width: 300, height: 50 },
      children: graph.getNode('boardVariant')!.components.children!,
    });
    graph.addNode(row);
    const first = { ...graph.getNode('root')!, id: 'first' };
    graph.addNode(first, row.id);
    const last = createTestNode('rect', {
      transform: { x: 220, width: 30, height: 10 },
      layoutChild: first.components.layoutChild!,
    });
    graph.addNode(last, row.id);
    graph.updateComponent(first.id, 'instanceOverrides', {
      properties: [instanceOverride('', field('appearance', 'visible'), false)],
    });
    const pool = sentPool(scene);
    const firstId = serializer.internedId(first.id)!;
    const lastId = serializer.internedId(last.id)!;
    expect(pool.get(firstId)?.visible).toBe(false);
    expect(pool.get(lastId)?.x).toBe(0);
    graph.updateComponent(first.id, 'instanceOverrides', { properties: [] });
    sentPool(scene, pool, new Set([first.id, row.id]));
    expect(pool.get(firstId)?.visible).toBe(true);
    expect(pool.get(lastId)?.x).toBe(100);
  });

  it('shows a nested instance when a property overrides its own hide', () => {
    const scene = nestedInstanceScene();
    scene.graph.updateComponent('cardSet', 'componentPropertyDefs', {
      definitions: [
        { id: 'vis', type: 'boolean', name: 'Visible', defaultValue: true },
      ],
    });
    scene.graph.updateComponent('leaf', 'componentPropertyRefs', {
      visible: 'vis',
    });
    scene.keep('leaf', [
      instanceOverride('', field('appearance', 'visible'), false),
    ]);
    expect(shownAt(scene, ...LEAF, 'leafVariant', 'dot')?.visible).toBe(true);
    expectPaintedAsShown(scene);
  });

  it('sends the height measured here when the inner record uses the foreign text box', () => {
    const scene = nestedInstanceScene({
      card: 'cards',
      board: 'boards',
      leaf: 'leaves',
    });
    scene
      .graphOf('boardVariant')
      .updateComponent('boardVariant', 'children', { flexLayout: undefined });
    scene
      .graphOf('cardVariant')
      .updateComponent('cardVariant', 'children', { flexLayout: undefined });
    scene
      .graphOf('word')
      .updateComponent('word', 'text', { autoResize: 'auto-height' });
    scene.keep('leaf', [instanceOverride('', label, 'override')]);
    overrideProvider();
    try {
      expect(shownAt(scene, ...LEAF, 'leafVariant', 'word')?.box[3]).toBe(20);
    } finally {
      setActiveTextLayoutMetricsProvider(null);
    }
  });

  it('sends layout changes omitted from a foreign instance without its own records', () => {
    const scene = nestedInstanceScene({
      card: 'cards',
      board: 'boards',
      leaf: 'leaves',
    });
    const pool = sentPool(scene);
    scene.graphOf('dot').updateComponent('dot', 'transform', { width: 1 });
    sentPool(scene, pool, scene.edited('dot'));
    expect(paintedLayers(scene, pool)).toEqual(shownLayers(scene));
  });

  it('sends a resized contour only on the instance that resized it', () => {
    const scene = nestedInstanceScene();
    scene.graph.updateComponent('boardVariant', 'children', {
      flexLayout: undefined,
    });
    scene.graph.updateComponent('cardVariant', 'children', {
      flexLayout: undefined,
    });
    scene.keep('leaf', [instanceOverride('badge', transform('width'), 12)]);
    const pool = sentPool(scene);
    const count = (id: string) =>
      pool
        .get(scene.serializer.internedId(id)!)!
        .instanceOverrides?.records.filter((record) => record.path).length ?? 0;
    expect([count('leaf'), count('card'), count('root')]).toEqual([1, 0, 0]);
    expect(paintedLayers(scene, pool)).toEqual(shownLayers(scene));
    for (const edit of [
      instanceOverride('card/leaf/dot', opacity, 0.5),
      instanceOverride('card/leaf/badge', transform('width'), 12),
    ]) {
      scene.keep('root', [edit]);
      sentPool(scene, pool, scene.edited('root'));
      expect(count('root')).toBe(0);
      expect(paintedLayers(scene, pool)).toEqual(shownLayers(scene));
    }
  });

  it('draws the position the instance gives an inner layer', () => {
    const scene = nestedInstanceScene();
    scene.keep('root', [
      instanceOverride('card/leaf/badge', transform('y'), 2),
    ]);
    scene.keep('leaf', [
      instanceOverride('badge', transform('x'), 30),
      instanceOverride('badge', transform('y'), 5),
    ]);
    expect(shownAt(scene, ...LEAF, 'leafVariant', 'badge')?.box).toEqual([
      30, 2, 6, 6,
    ]);
    expectPaintedAsShown(scene);
  });

  it('gives back a size the nested instance had laid out otherwise', () => {
    const scene = nestedInstanceScene();
    // The leaf stands 60 wide in its card, its bar narrowed with it.
    scene.keep('card', [instanceOverride('leaf', transform('width'), 60)]);
    scene.graph.updateComponent('leaf', 'layoutChild', {
      ...scene.graph.getNode('leaf')!.components.layoutChild!,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    // The root shows the leaf at the source width again.
    scene.keep('root', [
      instanceOverride('card/leaf', transform('width'), 100),
    ]);
    expect(shownAt(scene, ...LEAF, 'leafVariant', 'bar')?.box[2]).toBe(52);
    expectPaintedAsShown(scene);
  });

  it('draws the variant of a stretched nested instance at its box', () => {
    const scene = nestedInstanceScene();
    scene.keep('root', [
      instanceOverride('', transform('width'), 180),
      instanceOverride('card', transform('width'), 180),
    ]);
    expect(shownAt(scene, ...LEAF, 'leafVariant')?.box[2]).toBe(180);
    expectPaintedAsShown(scene);
  });

  it('draws a per-side border for the box it stands at', () => {
    const scene = nestedInstanceScene();
    scene.keep('root', [
      instanceOverride('card/leaf/dot', transform('width'), 24),
    ]);
    const { border } = shownAt(scene, ...LEAF, 'leafVariant', 'dot')!;
    expect(Math.max(...border!.flat().map(([x]) => x!))).toBe(24);
    expectPaintedAsShown(scene);
  });

  it('draws a path resized with its box', () => {
    const scene = nestedInstanceScene();
    scene.keep('leaf', [instanceOverride('badge', transform('width'), 12)]);
    expect(widest(shownAt(scene, ...LEAF, 'leafVariant', 'badge'))).toBe(12);
    // The size of the source again, where the leaf draws it wider.
    scene.keep('root', [
      instanceOverride('card/leaf/badge', transform('width'), 6),
    ]);
    expect(widest(shownAt(scene, ...LEAF, 'leafVariant', 'badge'))).toBe(6);
    expectPaintedAsShown(scene);
  });

  it('draws the fill rule an instance gives a path', () => {
    const scene = nestedInstanceScene();
    scene.keep('root', [
      instanceOverride('card/leaf/badge', field('path', 'fillRule'), 'evenodd'),
    ]);
    expect(
      shownAt(scene, ...LEAF, 'leafVariant', 'badge')?.outline?.fillRule,
    ).toBe(FILL_RULES.evenodd);
    expectPaintedAsShown(scene);
  });

  it('keeps an inner change on the layers of the variant it switches to', () => {
    const scene = nestedInstanceScene();
    scene.keep('leaf', [instanceOverride('dot', opacity, 0.5)]);
    scene.keep('card', [
      instanceOverride('leaf/bar', field('fills', 'fills'), [fill(0.4)]),
    ]);
    scene.keep('root', [instanceOverride('card/leaf', variant, 'leafWide')]);
    expect(shownAt(scene, ...LEAF, 'leafWide', 'dotWide')?.opacity).toBe(0.5);
    expect(shownAt(scene, ...LEAF, 'leafWide', 'barWide')?.red).toBe(102);
    expectPaintedAsShown(scene);
  });

  it('switches back to a variant an inner instance had replaced', () => {
    const scene = nestedInstanceScene();
    scene.keep('leaf', [instanceOverride('dot', opacity, 0.5)]);
    scene.keep('card', [
      instanceOverride('leaf', variant, 'leafWide'),
      instanceOverride('leaf/dot', transform('width'), 30),
    ]);
    scene.keep('root', [instanceOverride('card/leaf', variant, 'leafVariant')]);
    const dot = shownAt(scene, ...LEAF, 'leafVariant', 'dot');
    expect(dot?.opacity).toBe(0.5);
    expect(dot?.box[2]).toBe(30);
    expectPaintedAsShown(scene);
  });

  it('sets a property value over the one the nested instance set', () => {
    const scene = nestedInstanceScene();
    scene.keep('leaf', [
      instanceOverride('', label, 'Leaf'),
      instanceOverride('word', { kind: 'text-field', field: 'fontSize' }, 20),
    ]);
    scene.keep('root', [instanceOverride('card/leaf', label, 'Root')]);
    expect(shownAt(scene, ...LEAF, 'leafVariant', 'word')?.text).toBe('Root');
    expectPaintedAsShown(scene);
  });

  it('adds nothing for a nested instance that stands as it does alone', () => {
    const scene = nestedInstanceScene();
    scene.keep('leaf', [instanceOverride('dot', opacity, 0.5)]);
    const pool = sentPool(scene);
    const id = (name: string) => scene.serializer.internedId(name)!;
    expect(
      pool
        .get(id('leaf'))!
        .instanceOverrides!.records.map(({ sourceId }) => sourceId),
    ).toContain(id('dot'));
    expect(pool.get(id('root'))!.instanceOverrides?.records ?? []).toEqual([]);
  });

  it('sends what an instance inside a component of another page keeps', () => {
    const scene = nestedInstanceScene({ card: 'cards', board: 'boards' });
    scene.keep('leaf', [instanceOverride('dot', opacity, 0.5)]);
    scene.keep('card', [
      instanceOverride('leaf/bar', field('fills', 'fills'), [fill(0.4)]),
    ]);
    expect(shownAt(scene, ...LEAF, 'leafVariant', 'dot')?.opacity).toBe(0.5);
    expect(shownAt(scene, ...LEAF, 'leafVariant', 'bar')?.red).toBe(102);
    expectPaintedAsShown(scene);
  });
});

const changes = (prefix: string) => {
  const at = (...names: string[]) =>
    fc.constantFrom(...names.map((name) => `${prefix}${name}`));
  const size = fc.integer({ min: 1, max: 200 });
  return fc.array(
    fc.oneof(
      fc.tuple(
        at('dot', 'word', 'bar'),
        fc.constant(opacity),
        fc.constantFrom(0.25, 0.5, 1),
      ),
      fc.tuple(
        at('dot', 'word', 'bar'),
        fc.constant(field('appearance', 'visible')),
        fc.boolean(),
      ),
      fc.tuple(
        at('dot', 'word', 'bar', 'badge'),
        fc.constantFrom(
          transform('width'),
          transform('height'),
          transform('y'),
        ),
        size,
      ),
      fc.tuple(
        at('dot', 'bar'),
        fc.constant(field('fills', 'fills')),
        fc.constantFrom(0, 0.4, 0.8).map((r) => [fill(r)]),
      ),
      fc.tuple(
        at('word'),
        fc.constant({ kind: 'text-field', field: 'content' }),
        fc.constantFrom('Written', 'Other words'),
      ),
      fc.tuple(
        at('word'),
        fc.constant({ kind: 'text-field', field: 'fontSize' }),
        fc.integer({ min: 8, max: 20 }),
      ),
    ),
    { maxLength: 4 },
  );
};
const leafItself = (path: string) =>
  fc.array(
    fc.oneof(
      fc.tuple(
        fc.constant(path),
        fc.constant(variant),
        fc.constantFrom('leafVariant', 'leafWide'),
      ),
      fc.tuple(
        fc.constant(path),
        fc.constant(transform('width')),
        fc.integer({ min: 60, max: 200 }),
      ),
      fc.tuple(
        fc.constant(path),
        fc.constant(label),
        fc.constantFrom('One', 'Two'),
      ),
      fc.tuple(
        fc.constant(path),
        fc.constant(field('componentProperties', 'values', 'show')),
        fc.boolean(),
      ),
    ),
    { maxLength: 2 },
  );
type Change = readonly [string, object, unknown];
const overridesOf = (
  ...lists: readonly (readonly Change[])[]
): InstancePropertyOverride[] =>
  lists
    .flat()
    .map(([path, property, value]) => instanceOverride(path, property, value));
const leafValues = fc.array(
  fc.tuple(fc.constant(''), fc.constant(label), fc.constantFrom('A', 'B')),
  { maxLength: 1 },
);
const width = (path: string) =>
  fc.array(
    fc.tuple(
      fc.constant(path),
      fc.constant(transform('width')),
      fc.integer({ min: 60, max: 200 }),
    ),
    { maxLength: 1 },
  );

describe('nested records, for any overrides', () => {
  prop.prop(
    {
      leaf: changes(''),
      values: leafValues,
      card: changes('leaf/'),
      cardLeaf: leafItself('leaf'),
      root: changes('card/leaf/'),
      rootLeaf: leafItself('card/leaf'),
      cardWidth: width('card'),
      pages: fc.constantFrom(
        {},
        { leaf: 'leaves' },
        { card: 'cards' },
        { card: 'cards', board: 'boards' },
        { leaf: 'leaves', card: 'cards', board: 'boards' },
      ),
      later: changes('leaf/'),
      dotWidth: fc.integer({ min: 1, max: 30 }),
    },
    { numRuns: 150 },
  )(
    'are painted as the tree shows them, and stay so after edits on any page',
    ({ pages, later, dotWidth, ...kept }) => {
      const scene = nestedInstanceScene(pages);
      scene.keep('leaf', overridesOf(kept.values, kept.leaf));
      scene.keep('card', overridesOf(kept.cardLeaf, kept.card));
      scene.keep('root', overridesOf(kept.cardWidth, kept.rootLeaf, kept.root));
      const pool = sentPool(scene);
      expect(paintedLayers(scene, pool)).toEqual(shownLayers(scene));
      scene.keep('card', overridesOf(later));
      sentPool(scene, pool, scene.edited('card'));
      expect(paintedLayers(scene, pool)).toEqual(shownLayers(scene));
      scene.graphOf('dot').updateComponent('dot', 'transform', {
        width: dotWidth,
      });
      sentPool(scene, pool, scene.edited('dot'));
      expect(paintedLayers(scene, pool)).toEqual(shownLayers(scene));
    },
  );
});
