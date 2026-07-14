import fc from 'fast-check';
import {
  createNativeSceneResourceBundle,
  type NativeSceneNodeSnapshot,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT, DEFAULT_ITALIC } from '@repo/engine/nodes';
import { describe, expect, it } from 'vitest';
import {
  collectSceneResources,
  type SceneResourceCollectionMetrics,
} from '../../src/render-core/collectSceneResources';

function node(
  id: string,
  parentId: string | null,
  components: Partial<NativeSceneNodeSnapshot['components']> = {},
): NativeSceneNodeSnapshot {
  return {
    id,
    type: components.text ? 'text' : components.image ? 'image' : 'rect',
    name: id,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      ...components,
    },
  };
}

const text = {
  autoResize: 'fixed', verticalAlign: 'top', textTruncation: 'none', maxLines: null,
  leadingTrim: 'none', hangingPunctuation: false, hangingList: false,
  doc: {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{
        type: 'text', text: 'Hello', marks: [
          { type: 'fontFamily', attrs: { value: 'Inter' } },
          { type: 'fontWeight', attrs: { value: 700 } },
          { type: 'fontStyle', attrs: { value: 'italic' } },
        ],
      }],
    }],
  },
} as const;

function textWithFamilies(families: readonly string[]): NonNullable<NativeSceneNodeSnapshot['components']['text']> {
  return {
    ...text,
    doc: {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: families.map((family) => ({
          type: 'text', text: family || 'empty',
          marks: [{ type: 'fontFamily', attrs: { value: family } }],
        })),
      }],
    },
  };
}

function scene(nodes: readonly NativeSceneNodeSnapshot[], rootIds = ['root']): NativeSceneSnapshotV1 {
  return { schemaVersion: 1, nodes, rootIds };
}

function componentSet(id: string, variantId: string): NativeSceneNodeSnapshot[] {
  return [
    node(id, null, { component: { isComponent: true }, componentSet: { defaultVariantId: variantId } }),
    node(variantId, id, { component: { isComponent: true } }),
  ];
}

function bundle() {
  return createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [
      { id: 'unused-font', family: 'Unused', weight: 400, style: 'normal', bytes: [9] },
      { id: 'inter-bold-italic', family: 'Inter', weight: 700, style: 'italic', bytes: [1] },
    ],
    images: [
      { id: 'unused.png', mimeType: 'image/png', width: 1, height: 1, bytes: [9] },
      { id: 'hero.png', mimeType: 'image/png', width: 1, height: 1, bytes: [1] },
    ],
    variableSets: [{
      id: 'theme', name: 'Theme', variables: {
        'brand.primary': { name: 'Primary', type: 'color', value: { type: 'color', source: '#ff0000' } },
        'brand.alias': { name: 'Alias', type: 'color', value: { type: 'color', source: '{brand.primary}' } },
      },
    }],
    variableModes: [{ id: 'light', name: 'Light', group: 'Theme', selectedSets: [{ setId: 'theme', status: 'enabled' }] }],
    variableCollections: [{ id: 'appearance', name: 'Appearance', modeIds: ['light'] }],
    activeVariableModes: [{ collectionId: 'appearance', modeId: 'light' }],
  });
}

describe('collectSceneResources', () => {
  it('discovers exact fonts, images, variable closure, and component dependency closure', () => {
    const snapshot = scene([
      node('root', null, {
        instance: { mainComponentId: 'component', activeVariantId: 'component' },
        valueSources: { sources: { fill: { source: '{brand.alias}' } } },
        variableModeOverrides: { overrides: { appearance: 'light' } },
      }),
      node('component', null),
      node('component-text', 'component', { text }),
      node('component-image', 'component', { image: { src: 'hero.png', fit: 'cover' } }),
      node('unrelated', null, { image: { src: 'unused.png', fit: 'cover' } }),
    ]);

    const result = collectSceneResources(snapshot, bundle());
    expect(result.nodeIds).toEqual(['root', 'component', 'component-image', 'component-text']);
    expect(result.resources.fonts.map(({ id }) => id)).toEqual(['inter-bold-italic']);
    expect(result.resources.images.map(({ id }) => id)).toEqual(['hero.png']);
    expect(result.resources.variableSets.map(({ id }) => id)).toEqual(['theme']);
    expect(result.resources.variableModes.map(({ id }) => id)).toEqual(['light']);
    expect(result.resources.variableCollections.map(({ id }) => id)).toEqual(['appearance']);
    expect(result.resources.activeVariableModes).toHaveLength(1);
    expect(result.diagnostics).toEqual([]);
  });

  it('returns typed diagnostics for missing font, image, and variable resources', () => {
    const snapshot = scene([
      node('root', null, {
        text,
        image: { src: 'missing.png', fit: 'cover' },
        valueSources: { sources: { fill: { source: '{missing.path}' } } },
      }),
    ]);
    const result = collectSceneResources(
      snapshot,
      createNativeSceneResourceBundle({
        schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
        variableCollections: [], activeVariableModes: [],
      }),
    );
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing-resource', resourceKind: 'font' }),
      expect.objectContaining({ code: 'missing-resource', resourceKind: 'image', id: 'missing.png' }),
      expect.objectContaining({ code: 'missing-resource', resourceKind: 'variable', id: 'missing.path' }),
    ]));
  });

  it('ignores an empty font-family mark and selects the default font tuple', () => {
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [{
        id: 'default', family: DEFAULT_FONT_FAMILY, weight: DEFAULT_FONT_WEIGHT,
        style: DEFAULT_ITALIC ? 'italic' : 'normal', bytes: [1],
      }],
      images: [], variableSets: [], variableModes: [], variableCollections: [], activeVariableModes: [],
    });
    const result = collectSceneResources(scene([
      node('root', null, { text: textWithFamilies(['']) }),
    ]), resources);

    expect(result.resources.fonts.map(({ id }) => id)).toEqual(['default']);
    expect(result.diagnostics).toEqual([]);
  });

  it('orders missing font diagnostics by deterministic code-unit tuple order', () => {
    const result = collectSceneResources(scene([
      node('root', null, { text: textWithFamilies(['alpha', '!bang', '_under', 'Alpha']) }),
    ]), createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
      variableCollections: [], activeVariableModes: [],
    }));
    const suffix = `\0${DEFAULT_FONT_WEIGHT}\0${DEFAULT_ITALIC ? 1 : 0}`;

    expect(result.diagnostics.flatMap((item) => item.code === 'missing-resource' ? [item.id] : [])).toEqual([
      `!bang${suffix}`, `Alpha${suffix}`, `_under${suffix}`, `alpha${suffix}`,
    ]);
  });

  it('follows default and overridden instance swaps without treating text values as node ids', () => {
    const snapshot = scene([
      node('root', null, {
        instance: { mainComponentId: 'source-set', activeVariantId: 'source-variant' },
        componentProperties: { values: { swap: 'override-set', label: 'node-named-like-text' } },
      }),
      node('source-set', null, {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'source-variant' },
        componentPropertyDefs: {
          definitions: [
            { id: 'swap', name: 'Icon', type: 'instanceSwap', defaultValue: 'default-set', preferredValues: ['preferred-set'] },
            { id: 'label', name: 'Label', type: 'text', defaultValue: 'node-named-like-text' },
          ],
        },
      }),
      node('source-variant', 'source-set', { component: { isComponent: true } }),
      ...componentSet('default-set', 'default'),
      ...componentSet('preferred-set', 'preferred'),
      ...componentSet('override-set', 'override'),
      node('node-named-like-text', null),
    ]);

    expect(collectSceneResources(snapshot, bundle()).nodeIds).toEqual([
      'root',
      'override-set',
      'override',
      'source-set',
      'default-set',
      'default',
      'preferred-set',
      'preferred',
      'source-variant',
    ]);
  });

  it('follows a nested main-component property reference to its definition owner', () => {
    const snapshot = scene(
      [
        node('nested', 'source-variant', {
          instance: { mainComponentId: 'default-set', activeVariantId: 'default' },
          componentPropertyRefs: { mainComponent: 'swap' },
        }),
        node('source-set', null, {
          component: { isComponent: true },
          componentSet: { defaultVariantId: 'source-variant' },
          componentPropertyDefs: {
            definitions: [{
              id: 'swap', name: 'Icon', type: 'instanceSwap', defaultValue: 'default-set',
              preferredValues: ['preferred-set'],
            }],
          },
        }),
        node('source-variant', 'source-set', { component: { isComponent: true } }),
        ...componentSet('default-set', 'default'),
        ...componentSet('preferred-set', 'preferred'),
        node('swap', null),
      ],
      ['nested'],
    );

    const result = collectSceneResources(snapshot, bundle());
    expect(result.nodeIds).toEqual([
      'nested',
      'default',
      'default-set',
      'source-set',
      'preferred-set',
      'preferred',
      'source-variant',
    ]);
    expect(result.nodeIds).not.toContain('swap');
  });

  it('discovers node expressions and variable composite/modifier references', () => {
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableModes: [], variableCollections: [], activeVariableModes: [],
      variableSets: [
        {
          id: 'tokens', name: 'Tokens',
          variables: {
            seed: { name: 'Seed', type: 'number', value: { type: 'number', source: '1' } },
            modified: {
              name: 'Modified', type: 'color',
              value: {
                type: 'color', source: '#fff',
                modifier: { type: 'mix', value: '{missing.alpha}', color: '{missing.color}', space: 'srgb' },
              },
            },
            type: {
              name: 'Type', type: 'typography',
              value: {
                type: 'typography',
                parts: {
                  fontFamily: 'Inter', fontSize: '{missing.size}', fontWeight: '400',
                  lineHeight: '{missing.line}', letterSpacing: '0',
                },
              },
            },
          },
        },
        {
          id: 'dependencies', name: 'Dependencies',
          variables: {
            'missing.alpha': { name: 'Alpha', type: 'opacity', value: { type: 'opacity', source: '0.5' } },
            'missing.color': { name: 'Color', type: 'color', value: { type: 'color', source: '#000' } },
            'missing.size': { name: 'Size', type: 'fontSize', value: { type: 'fontSize', source: '16' } },
            'missing.line': { name: 'Line', type: 'lineHeight', value: { type: 'lineHeight', source: '20' } },
            'missing.node': { name: 'Node', type: 'number', value: { type: 'number', source: '1' } },
          },
        },
      ],
    });
    const result = collectSceneResources(
      scene([
        node('root', null, {
          valueSources: { sources: { opacity: { source: 'clamp({seed}, {missing.node}, 1)' } } },
        }),
      ]),
      resources,
    );
    expect(result.resources.variableSets.map(({ id }) => id)).toEqual(['dependencies', 'tokens']);
    expect(result.diagnostics).toEqual([]);
  });

  it('discovers modifier sources on node value sources and text mark variable refs', () => {
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [], images: [], variableModes: [], variableCollections: [], activeVariableModes: [],
      variableSets: [{
        id: 'tokens', name: 'Tokens', variables: {
          'present.alpha': { name: 'Alpha', type: 'opacity', value: { type: 'opacity', source: '0.5' } },
          'text.size': { name: 'Size', type: 'fontSize', value: { type: 'fontSize', source: '16' } },
        },
      }],
    });
    const markedText = {
      ...text,
      doc: {
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{
            type: 'text', text: 'Bound',
            marks: [{ type: 'fontSize', attrs: { value: 16, variableRef: 'text.size' } }],
          }],
        }],
      },
    } as NonNullable<NativeSceneNodeSnapshot['components']['text']>;
    const result = collectSceneResources(scene([
      node('root', null, {
        text: markedText,
        valueSources: {
          sources: {
            fill: {
              source: '#fff',
              modifier: {
                type: 'mix', value: '{present.alpha}', color: '{missing.color}', space: 'srgb',
              },
            },
          },
        },
      }),
    ]), resources);

    expect(result.resources.variableSets.map(({ id }) => id)).toEqual(['tokens']);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'missing-resource', resourceKind: 'variable', id: 'missing.color',
    }));
    expect(result.diagnostics).not.toContainEqual(expect.objectContaining({
      code: 'missing-resource', resourceKind: 'variable', id: 'present.alpha',
    }));
    expect(result.diagnostics).not.toContainEqual(expect.objectContaining({
      code: 'missing-resource', resourceKind: 'variable', id: 'text.size',
    }));
  });

  it('uses indexed queue work for large component and variable closures', () => {
    const dependentNodes = Array.from({ length: 2_000 }, (_, index) =>
      node(`child-${index}`, 'owner', { componentPropertyRefs: { mainComponent: 'swap' } }),
    );
    const variables = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
      `token.${index}`,
      { name: `Token ${index}`, type: 'number' as const, value: { type: 'number' as const, source: '1' } },
    ]));
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableModes: [], variableCollections: [], activeVariableModes: [],
      variableSets: [{ id: 'tokens', name: 'Tokens', variables }],
    });
    const sources = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [
      `target.${index}`, { source: `{token.${index}}` },
    ]));
    const metrics: SceneResourceCollectionMetrics = {
      nodeDequeues: 0,
      definitionOwnerLookups: 0,
      variableOwnerLookups: 0,
      dependencyDequeues: 0,
    };
    const result = collectSceneResources(scene([
      node('owner', null, {
        component: { isComponent: true },
        componentPropertyDefs: {
          definitions: [{
            id: 'swap', name: 'Swap', type: 'instanceSwap', defaultValue: 'owner', preferredValues: [],
          }],
        },
        valueSources: { sources },
      }),
      ...dependentNodes,
    ], ['owner']), resources, metrics);

    expect(result.nodeIds).toHaveLength(2_001);
    expect(metrics.nodeDequeues).toBeLessThanOrEqual(4_002);
    expect(metrics.definitionOwnerLookups).toBe(2_000);
    expect(metrics.variableOwnerLookups).toBe(100);
    expect(metrics.dependencyDequeues).toBeLessThanOrEqual(104);
  });

  it('builds shared-definition candidate membership once for many owners and references', () => {
    const ownerCount = 80;
    const referencesPerOwner = 20;
    const nodes = Array.from({ length: ownerCount }, (_, ownerIndex) => {
      const ownerId = `owner-${ownerIndex}`;
      return [
        node(ownerId, null, {
          component: { isComponent: true },
          componentPropertyDefs: {
            definitions: [{
              id: 'shared-swap', name: 'Swap', type: 'instanceSwap',
              defaultValue: ownerId, preferredValues: [],
            }],
          },
        }),
        ...Array.from({ length: referencesPerOwner }, (_, referenceIndex) =>
          node(`${ownerId}-ref-${referenceIndex}`, ownerId, {
            componentPropertyRefs: { mainComponent: 'shared-swap' },
          }),
        ),
      ];
    }).flat();
    const metrics = {
      nodeDequeues: 0,
      definitionOwnerLookups: 0,
      variableOwnerLookups: 0,
      dependencyDequeues: 0,
      definitionOwnerCandidateSetBuilds: 0,
    };

    const result = collectSceneResources(
      scene(nodes, Array.from({ length: ownerCount }, (_, index) => `owner-${index}`)),
      bundle(),
      metrics,
    );

    expect(result.nodeIds).toHaveLength(ownerCount * (referencesPerOwner + 1));
    expect(metrics.definitionOwnerLookups).toBe(ownerCount * referencesPerOwner);
    expect(metrics.definitionOwnerCandidateSetBuilds).toBe(1);
  });

  it('keeps NUL-containing diagnostic tuples distinct and canonically ordered when shuffled', () => {
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
      variableCollections: [{ id: 'collection', name: 'Collection', modeIds: [] }],
      activeVariableModes: [],
    });
    const firstNode = node('c', null, {
      variableModeOverrides: { overrides: { collection: 'a\u0000b' } },
    });
    const secondNode = node('b\u0000c', null, {
      variableModeOverrides: { overrides: { collection: 'a' } },
    });
    const first = collectSceneResources(scene([firstNode, secondNode], ['c', 'b\u0000c']), resources);
    const second = collectSceneResources(scene([secondNode, firstNode], ['b\u0000c', 'c']), resources);

    expect(first.diagnostics).toEqual([
      expect.objectContaining({ resourceKind: 'variable-mode', id: 'a', referencedBy: 'b\u0000c' }),
      expect.objectContaining({ resourceKind: 'variable-mode', id: 'a\u0000b', referencedBy: 'c' }),
    ]);
    expect(second).toEqual(first);
  });

  it('orders NUL-containing font families by structured tuple fields', () => {
    const result = collectSceneResources(scene([
      node('root', null, { text: textWithFamilies(['A\u0000', 'A']) }),
    ]), createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
      variableCollections: [], activeVariableModes: [],
    }));
    const suffix = `\u0000${DEFAULT_FONT_WEIGHT}\u0000${DEFAULT_ITALIC ? 1 : 0}`;

    expect(result.diagnostics.map((diagnostic) =>
      diagnostic.code === 'missing-resource' ? diagnostic.id : '',
    )).toEqual([`A${suffix}`, `A\u0000${suffix}`]);
  });

  it.each([
    {
      expected: { resourceKind: 'variable-collection', id: 'missing-collection' },
      resources: () => bundle(),
      overrides: { 'missing-collection': 'light' },
    },
    {
      expected: { resourceKind: 'variable-mode', id: 'missing-mode' },
      resources: () => bundle(),
      overrides: { appearance: 'missing-mode' },
    },
    {
      expected: { resourceKind: 'variable-set', id: 'missing-set' },
      resources: () => ({
        ...bundle(),
        variableSets: [],
        variableModes: [{
          ...bundle().variableModes[0]!,
          selectedSets: [{ setId: 'missing-set', status: 'enabled' as const }],
        }],
      }),
      overrides: { appearance: 'light' },
    },
  ])('reports missing variable override closure resources %#', ({ expected, resources, overrides }) => {
    const result = collectSceneResources(
      scene([
        node('root', null, {
          variableModeOverrides: {
            overrides: Object.fromEntries(
              Object.entries(overrides).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
            ),
          },
        }),
      ]),
      resources() as ReturnType<typeof bundle>,
    );
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'missing-resource', ...expected }));
  });

  it('closes selected variable modes over every set they reference', () => {
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [], images: [],
      variableSets: [
        { id: 'other', name: 'Other', variables: {
          spacing: { name: 'Spacing', type: 'number', value: { type: 'number', source: '8' } },
        } },
        { id: 'theme', name: 'Theme', variables: {
          brand: { name: 'Brand', type: 'color', value: { type: 'color', source: '#ff0000' } },
        } },
      ],
      variableModes: [{
        id: 'light', name: 'Light', group: 'Theme',
        selectedSets: [
          { setId: 'other', status: 'enabled' },
          { setId: 'theme', status: 'enabled' },
        ],
      }],
      variableCollections: [{ id: 'appearance', name: 'Appearance', modeIds: ['light'] }],
      activeVariableModes: [{ collectionId: 'appearance', modeId: 'light' }],
    });
    const result = collectSceneResources(scene([
      node('root', null, {
        valueSources: { sources: { fill: { source: '{brand}' } } },
        variableModeOverrides: { overrides: { appearance: 'light' } },
      }),
    ]), resources);
    expect(result.resources.variableSets.map(({ id }) => id)).toEqual(['other', 'theme']);
  });

  it('canonicalizes ordering independently of root order and does not mutate inputs', () => {
    fc.assert(fc.property(fc.shuffledSubarray(['a', 'b', 'c'], { minLength: 3, maxLength: 3 }), (ids) => {
      const nodes = ids.map((id) => node(id, null));
      const input = scene(nodes, ids);
      const before = JSON.stringify(input);
      const result = collectSceneResources(input, bundle());
      expect(result.nodeIds).toEqual(['a', 'b', 'c']);
      expect(JSON.stringify(input)).toBe(before);
      expect(collectSceneResources(input, bundle())).toEqual(result);
    }));
  });

  it('canonicalizes resources and diagnostics across shuffled equivalent DTOs', () => {
    const base = bundle();
    const first = collectSceneResources(scene([
      node('b', null, { image: { src: 'missing-b', fit: 'cover' } }),
      node('a', null, {
        image: { src: 'missing-a', fit: 'cover' },
        valueSources: { sources: { z: { source: '{missing.z}' }, a: { source: '{missing.a}' } } },
      }),
    ], ['b', 'a']), base);
    const second = collectSceneResources(scene([
      node('a', null, {
        image: { src: 'missing-a', fit: 'cover' },
        valueSources: { sources: { a: { source: '{missing.a}' }, z: { source: '{missing.z}' } } },
      }),
      node('b', null, { image: { src: 'missing-b', fit: 'cover' } }),
    ], ['a', 'b']), {
      ...base,
      fonts: [...base.fonts].reverse(),
      images: [...base.images].reverse(),
      variableSets: [...base.variableSets].reverse(),
    });

    expect(second).toEqual(first);
  });
});
