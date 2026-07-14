import fc from 'fast-check';
import {
  createNativeSceneResourceBundle,
  type NativeSceneNodeSnapshot,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import { collectSceneResources } from '../../src/render-core/collectSceneResources';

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

function scene(nodes: readonly NativeSceneNodeSnapshot[], rootIds = ['root']): NativeSceneSnapshotV1 {
  return { schemaVersion: 1, nodes, rootIds };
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

    const result = collectSceneResources(snapshot, bundle(), ['root']);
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
      ['root'],
    );
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing-resource', resourceKind: 'font' }),
      expect.objectContaining({ code: 'missing-resource', resourceKind: 'image', id: 'missing.png' }),
      expect.objectContaining({ code: 'missing-resource', resourceKind: 'variable', id: 'missing.path' }),
    ]));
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
      const result = collectSceneResources(input, bundle(), ids);
      expect(result.nodeIds).toEqual(['a', 'b', 'c']);
      expect(JSON.stringify(input)).toBe(before);
      expect(collectSceneResources(input, bundle(), ids)).toEqual(result);
    }));
  });
});
