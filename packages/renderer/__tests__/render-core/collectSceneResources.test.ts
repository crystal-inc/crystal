import { readFileSync } from 'node:fs';
import { createCandidateResourceDecoder } from '../../src/render-core/browserCandidateRuntime/candidateResourceDecoder';
import { describe, expect, it, vi } from 'vitest';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  canonicalizeNativeSceneResourceBundle,
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { uniformValue } from '@repo/shared';
import * as rendererPublicApi from '../../src';
import type {
  CollectedSceneResourcesV1,
  SceneResourceCollectionDiagnosticV1,
  SceneResourceReferenceV1,
} from '../../src';
import * as sceneResourceSource from '../../src/render-core/SceneResourceSource';

import {
  collectOwnedSceneResources,
  collectSceneResources,
  NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1,
} from '../../src/render-core/collectSceneResources';

const NODE_IMAGE_RESOURCE_ID = '1'.repeat(40);
const FILL_IMAGE_RESOURCE_ID = '2'.repeat(40);
const STROKE_IMAGE_RESOURCE_ID = '3'.repeat(40);
const UNUSED_IMAGE_RESOURCE_ID = '4'.repeat(40);
const POLYGON_IMAGE_RESOURCE_ID = '5'.repeat(40);
const STAR_IMAGE_RESOURCE_ID = '6'.repeat(40);
const MISSING_IMAGE_RESOURCE_ID = '9'.repeat(40);

it('does not reintroduce the non-preemptible snapshot decode/encode round-trip', () => {
  const source = readFileSync(
    'src/render-core/collectSceneResources.ts',
    'utf8',
  );
  expect(source).not.toMatch(/decodeNativeSceneSnapshot/);
  expect(source).not.toMatch(/encodeNativeSceneSnapshot/);
});

function node(
  type: Parameters<typeof createNode>[0],
  id: string,
  init?: Parameters<typeof createNode>[1],
) {
  const value = createNode(type, init);
  value.id = id;
  value.name = id;
  return value;
}

function emptyBundle() {
  return createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
}

function selectedRootFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'root-a'));
  graph.addNode(node('rect', 'child-a'), 'root-a');
  graph.addNode(
    node('frame', 'instance-a', {
      instance: {
        componentSetId: 'component-a',
        variantId: 'component-a-variant',
      },
    }),
    'root-a',
  );
  graph.addNode(node('frame', 'root-b'));
  graph.addNode(node('ellipse', 'child-b'), 'root-b');
  graph.addNode(
    node('frame', 'instance-b', {
      instance: {
        componentSetId: 'component-b',
        variantId: 'component-b-variant',
      },
    }),
    'root-b',
  );
  graph.addNode(
    node('frame', 'component-a', {
      componentSet: {
        defaultVariantId: 'component-a-variant',
        variantAxes: [],
      },
    }),
  );
  graph.addNode(
    node('frame', 'component-a-variant', {
      componentVariant: { coordinates: {} },
    }),
    'component-a',
  );
  graph.addNode(
    node('frame', 'component-b', {
      componentSet: {
        defaultVariantId: 'component-b-variant',
        variantAxes: [],
      },
    }),
  );
  graph.addNode(
    node('frame', 'component-b-variant', {
      componentVariant: { coordinates: {} },
    }),
    'component-b',
  );
  return encodeNativeSceneSnapshot(graph, ['root-a', 'root-b']);
}

function fontImageFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'root'));

  const text = node('text', 'text');
  text.components.text!.doc = buildTextDocFragment([
    { runs: [{ text: 'Default', marks: [] }] },
    {
      runs: [
        {
          text: 'Custom',
          marks: [
            { type: 'fontFamily', attrs: { value: 'Custom' } },
            { type: 'fontWeight', attrs: { value: 700 } },
            { type: 'fontStyle', attrs: { value: 'italic' } },
          ],
        },
        {
          text: 'Empty family',
          marks: [
            { type: 'fontFamily', attrs: { value: '' } },
            { type: 'fontWeight', attrs: { value: 500 } },
          ],
        },
      ],
    },
  ]);
  graph.addNode(text, 'root');
  graph.addNode(
    node('image', 'node-image', {
      image: { src: NODE_IMAGE_RESOURCE_ID, fit: 'contain' },
    }),
    'root',
  );
  graph.addNode(
    node('rect', 'paint-images', {
      fills: {
        fills: [
          {
            referenceId: 'fill-1',
            paint: {
              type: 'image',
              imageHash: FILL_IMAGE_RESOURCE_ID,
              scaleMode: 'fill',
            },
            opacity: 1,
            visible: true,
          },
          {
            referenceId: 'fill-2',
            paint: {
              type: 'image',
              imageHash: FILL_IMAGE_RESOURCE_ID,
              scaleMode: 'fit',
            },
            opacity: 0.5,
            visible: true,
          },
        ],
      },
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-1',
            paint: {
              type: 'image',
              imageHash: STROKE_IMAGE_RESOURCE_ID,
              scaleMode: 'tile',
            },
            weight: uniformValue(2),
            opacity: 1,
            position: 'inside',
            visible: true,
          },
        ],
      },
    }),
    'root',
  );

  const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'font-inter-400',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: [1, 2],
      },
      {
        id: 'font-inter-500',
        family: 'Inter',
        weight: 500,
        style: 'normal',
        bytes: [3, 4, 5],
      },
      {
        id: 'z-custom',
        family: 'Custom',
        weight: 700,
        style: 'italic',
        // Same physical subset: keep the canonical ID tie-break covered.
        subsetTag: 'cyrillic',
        bytes: [6],
      },
      {
        id: 'a-custom',
        family: 'Custom',
        weight: 700,
        style: 'italic',
        subsetTag: 'cyrillic',
        bytes: [7, 8, 9, 10],
      },
      {
        id: 'unused-font',
        family: 'Unused',
        weight: 400,
        style: 'normal',
        bytes: [11],
      },
    ],
    images: [
      {
        id: NODE_IMAGE_RESOURCE_ID,
        mimeType: 'image/png',
        width: 10,
        height: 20,
        bytes: [20],
      },
      {
        id: FILL_IMAGE_RESOURCE_ID,
        mimeType: 'image/jpeg',
        width: 30,
        height: 40,
        bytes: [21, 22],
      },
      {
        id: STROKE_IMAGE_RESOURCE_ID,
        mimeType: 'image/webp',
        width: 50,
        height: 60,
        bytes: [23, 24, 25],
      },
      {
        id: UNUSED_IMAGE_RESOURCE_ID,
        mimeType: 'image/png',
        width: 1,
        height: 1,
        bytes: [26],
      },
    ],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });

  return { snapshot, bundle };
}

function missingDiagnosticsFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'root'));

  for (const id of ['text-a', 'text-b']) {
    const text = node('text', id);
    text.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Missing twice',
            marks: [
              { type: 'fontFamily', attrs: { value: 'Missing\u0000Family' } },
              { type: 'fontWeight', attrs: { value: 600 } },
              { type: 'fontStyle', attrs: { value: 'italic' } },
            ],
          },
          {
            text: 'Again',
            marks: [
              { type: 'fontFamily', attrs: { value: 'Missing\u0000Family' } },
              { type: 'fontWeight', attrs: { value: 600 } },
              { type: 'fontStyle', attrs: { value: 'italic' } },
            ],
          },
        ],
      },
    ]);
    graph.addNode(text, 'root');
  }

  graph.addNode(
    node('rect', 'image-a', {
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: MISSING_IMAGE_RESOURCE_ID,
              scaleMode: 'fill',
            },
            opacity: 1,
            visible: true,
          },
          {
            paint: {
              type: 'image',
              imageHash: MISSING_IMAGE_RESOURCE_ID,
              scaleMode: 'fit',
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    }),
    'root',
  );
  graph.addNode(
    node('image', 'image-b', {
      image: { src: MISSING_IMAGE_RESOURCE_ID, fit: 'fill' },
    }),
    'root',
  );
  graph.addNode(
    node('image', 'x', { image: { src: 'img\u0000node', fit: 'fill' } }),
    'root',
  );
  graph.addNode(
    node('image', 'node\u0000x', { image: { src: 'img', fit: 'fill' } }),
    'root',
  );

  for (const id of ['token-a', 'token-b']) {
    graph.addNode(
      node('rect', id, {
        valueSources: {
          sources: {
            'transform:width': { source: '{missing.var} + {missing.var}' },
            'transform:height': { source: '{missing.var}' },
          },
        },
      }),
      'root',
    );
  }
  return encodeNativeSceneSnapshot(graph, ['root']);
}

function componentClosureFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'screen'));
  graph.addNode(
    node('frame', 'screen-instance', {
      instance: {
        componentSetId: 'button-set',
        variantId: 'button-active',
      },
      componentProperties: {
        values: {
          'icon-swap': 'overridden-icon-set',
          label: 'ignored-component',
        },
      },
    }),
    'screen',
  );
  graph.addNode(
    node('frame', 'button-set', {
      componentSet: { defaultVariantId: 'button-default', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'icon-swap',
            name: 'Icon',
            type: 'instanceSwap',
            defaultValue: 'default-icon-set',
            preferredValues: ['preferred-icon-set'],
          },
          {
            id: 'label',
            name: 'Label',
            type: 'text',
            defaultValue: 'Default',
          },
        ],
      },
    }),
  );
  graph.addNode(
    node('frame', 'button-default', {
      componentVariant: { coordinates: {} },
    }),
    'button-set',
  );
  graph.addNode(
    node('frame', 'button-active', {
      componentVariant: { coordinates: {} },
    }),
    'button-set',
  );
  graph.addNode(
    node('frame', 'nested-instance', {
      instance: {
        componentSetId: 'default-icon-set',
        variantId: 'default-icon',
      },
      componentPropertyRefs: { mainComponent: 'icon-swap' },
    }),
    'button-active',
  );

  for (const [setId, variantId] of [
    ['default-icon-set', 'default-icon'],
    ['preferred-icon-set', 'preferred-icon'],
    ['overridden-icon-set', 'overridden-icon'],
  ] as const) {
    graph.addNode(
      node('frame', setId, {
        componentSet: { defaultVariantId: variantId, variantAxes: [] },
      }),
    );
    graph.addNode(
      node('frame', variantId, { componentVariant: { coordinates: {} } }),
      setId,
    );
  }

  graph.addNode(node('frame', 'disconnected-root'));
  graph.addNode(node('frame', 'ignored-component'), 'disconnected-root');
  return encodeNativeSceneSnapshot(graph, ['screen', 'disconnected-root']);
}

function tokenReferenceFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'root'));
  graph.addNode(
    node('rect', 'bindings', {
      valueSources: {
        sources: {
          'transform:width': { source: '{root.color}' },
          'transform:height': { source: 'calc({expression.number} + 1)' },
          'transform:x': {
            source: '#ffffff',
            modifier: {
              type: 'mix',
              value: '{modifier.amount}',
              color: '{modifier.color}',
              space: 'srgb',
            },
          },
          'transform:y': { source: '{composite.shadow}' },
          'transform:rotation': { source: '{transitive.start}' },
        },
      },
    }),
    'root',
  );
  const text = node('text', 'bound-text');
  text.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Bound',
          marks: [
            {
              type: 'fontSize',
              attrs: { value: 16, tokenRef: 'text.size' },
            },
          ],
        },
      ],
    },
  ]);
  graph.addNode(text, 'root');

  const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'inter',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: [1],
      },
    ],
    images: [],
    tokenSets: [
      {
        id: 'set-root-a',
        name: 'Root A',
        tokens: {
          'root.color': {
            name: 'Root color',
            type: 'color',
            value: {
              type: 'color',
              source: '{dep.color}',
              modifier: {
                type: 'mix',
                value: '{dep.amount}',
                color: '{dep.mix}',
                space: 'srgb',
              },
            },
          },
          'expression.number': {
            name: 'Expression',
            type: 'number',
            value: { type: 'number', source: '{dep.number} + 1' },
          },
        },
      },
      {
        id: 'set-root-b',
        name: 'Root B',
        tokens: {
          'root.color': {
            name: 'Alternate root color',
            type: 'color',
            value: { type: 'color', source: '#ffffff' },
          },
        },
      },
      {
        id: 'set-deps',
        name: 'Dependencies',
        tokens: {
          'dep.color': {
            name: 'Color',
            type: 'color',
            value: { type: 'color', source: '#112233' },
          },
          'dep.amount': {
            name: 'Amount',
            type: 'number',
            value: { type: 'number', source: '0.5' },
          },
          'dep.mix': {
            name: 'Mix',
            type: 'color',
            value: { type: 'color', source: '#445566' },
          },
          'dep.number': {
            name: 'Number',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
          'modifier.amount': {
            name: 'Modifier amount',
            type: 'number',
            value: { type: 'number', source: '0.25' },
          },
          'modifier.color': {
            name: 'Modifier color',
            type: 'color',
            value: { type: 'color', source: '#abcdef' },
          },
          'text.size': {
            name: 'Text size',
            type: 'fontSize',
            value: { type: 'fontSize', source: '16' },
          },
        },
      },
      {
        id: 'set-composite',
        name: 'Composite',
        tokens: {
          'composite.shadow': {
            name: 'Shadow',
            type: 'effect',
            value: {
              type: 'effect',
              parts: {
                type: 'dropShadow',
                color: '{dep.color}',
                x: '0',
                y: '0',
                radius: '4',
                spread: '0',
              },
            },
          },
        },
      },
      {
        id: 'set-start',
        name: 'Start',
        tokens: {
          'transitive.start': {
            name: 'Start',
            type: 'number',
            value: { type: 'number', source: '{transitive.middle} + 1' },
          },
        },
      },
      {
        id: 'set-middle',
        name: 'Middle',
        tokens: {
          'transitive.middle': {
            name: 'Middle',
            type: 'number',
            value: { type: 'number', source: '{transitive.end} + 1' },
          },
          'transitive.end': {
            name: 'End',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
        },
      },
      {
        id: 'unused-set',
        name: 'Unused',
        tokens: {
          unused: {
            name: 'Unused',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
        },
      },
    ],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  return { snapshot, bundle };
}

function tokenThemeFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'root'));
  graph.addNode(
    node('rect', 'override-node', {
      valueSources: {
        sources: { 'transform:width': { source: '{theme.value}' } },
      },
      themeOverrides: {
        overrides: {
          'collection-theme': 'missing-mode',
          'missing-collection': 'mode-light',
        },
      },
    }),
    'root',
  );
  const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    tokenSets: [
      {
        id: 'set-theme-a',
        name: 'Theme A',
        tokens: {
          'theme.value': {
            name: 'Theme value A',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
        },
      },
      {
        id: 'set-theme-b',
        name: 'Theme B',
        tokens: {
          'theme.value': {
            name: 'Theme value B',
            type: 'number',
            value: { type: 'number', source: '2' },
          },
        },
      },
      {
        id: 'set-extra',
        name: 'Extra',
        tokens: {
          extra: {
            name: 'Extra',
            type: 'number',
            value: { type: 'number', source: '3' },
          },
        },
      },
      {
        id: 'set-disabled',
        name: 'Disabled',
        tokens: {
          'disabled.start': {
            name: 'Disabled start',
            type: 'number',
            value: { type: 'number', source: '{missing.transitive}' },
          },
        },
      },
      {
        id: 'set-unused',
        name: 'Unused',
        tokens: {
          unused: {
            name: 'Unused',
            type: 'number',
            value: { type: 'number', source: '4' },
          },
        },
      },
    ],
    themes: [
      {
        id: 'mode-light',
        name: 'Light',
        themeGroupId: 'collection-theme',
        tokenSetStatuses: [
          { tokenSetId: 'set-theme-a', status: 'enabled' },
          { tokenSetId: 'set-theme-b', status: 'disabled' },
          { tokenSetId: 'set-extra', status: 'reference-only' },
          { tokenSetId: 'set-disabled', status: 'disabled' },
        ],
      },
      {
        id: 'mode-dark',
        name: 'Dark',
        themeGroupId: 'collection-theme',
        tokenSetStatuses: [
          { tokenSetId: 'set-theme-a', status: 'disabled' },
          { tokenSetId: 'set-theme-b', status: 'enabled' },
          { tokenSetId: 'set-extra', status: 'reference-only' },
          { tokenSetId: 'set-disabled', status: 'disabled' },
        ],
      },
      {
        id: 'mode-secondary',
        name: 'Secondary',
        themeGroupId: 'collection-secondary',
        tokenSetStatuses: [
          { tokenSetId: 'set-theme-a', status: 'disabled' },
          { tokenSetId: 'set-theme-b', status: 'enabled' },
          { tokenSetId: 'set-extra', status: 'reference-only' },
          { tokenSetId: 'set-disabled', status: 'disabled' },
        ],
      },
      {
        id: 'mode-other',
        name: 'Other',
        themeGroupId: 'collection-unselected',
        tokenSetStatuses: [{ tokenSetId: 'set-unused', status: 'enabled' }],
      },
    ],
    themeGroups: [
      {
        id: 'collection-theme',
        name: 'Theme',
        themeIds: ['mode-light', 'mode-dark'],
      },
      {
        id: 'collection-secondary',
        name: 'Secondary',
        themeIds: ['mode-secondary'],
      },
      {
        id: 'collection-unselected',
        name: 'Other',
        themeIds: ['mode-other'],
      },
    ],
    activeThemes: [
      { themeGroupId: 'collection-theme', themeId: 'mode-light' },
      { themeGroupId: 'collection-secondary', themeId: 'mode-secondary' },
      { themeGroupId: 'collection-unselected', themeId: 'mode-other' },
    ],
  });
  return { snapshot, bundle };
}

function overrideModeMembershipMismatchFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(
    node('rect', 'override-membership-root', {
      themeOverrides: {
        overrides: { 'collection-a': 'mode-b' },
      },
    }),
  );
  return {
    snapshot: encodeNativeSceneSnapshot(graph, ['override-membership-root']),
    bundle: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [
        {
          id: 'set-a',
          name: 'Set A',
          tokens: {
            a: {
              name: 'A',
              type: 'number',
              value: { type: 'number', source: '1' },
            },
          },
        },
        {
          id: 'set-b',
          name: 'Set B',
          tokens: {
            b: {
              name: 'B',
              type: 'number',
              value: { type: 'number', source: '2' },
            },
          },
        },
      ],
      themes: [
        {
          id: 'mode-a',
          name: 'Mode A',
          themeGroupId: 'collection-a',
          tokenSetStatuses: [{ tokenSetId: 'set-a', status: 'enabled' }],
        },
        {
          id: 'mode-b',
          name: 'Mode B',
          themeGroupId: 'collection-b',
          tokenSetStatuses: [{ tokenSetId: 'set-b', status: 'enabled' }],
        },
      ],
      themeGroups: [
        { id: 'collection-a', name: 'A', themeIds: ['mode-a'] },
        { id: 'collection-b', name: 'B', themeIds: ['mode-b'] },
      ],
      activeThemes: [
        { themeGroupId: 'collection-a', themeId: 'mode-a' },
        { themeGroupId: 'collection-b', themeId: 'mode-b' },
      ],
    }),
  };
}

function malformedClosureFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(
    node('rect', 'root', {
      valueSources: {
        sources: { 'transform:width': { source: '{root.value}' } },
      },
    }),
  );
  const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    tokenSets: [
      {
        id: 'set-valid',
        name: 'Valid',
        tokens: {
          'root.value': {
            name: 'Root',
            type: 'number',
            value: { type: 'number', source: '1' },
          },
        },
      },
    ],
    themes: [
      {
        id: 'mode-broken',
        name: 'Broken',
        themeGroupId: 'collection-broken',
        tokenSetStatuses: [{ tokenSetId: 'set-valid', status: 'enabled' }],
      },
      {
        id: 'mode-valid',
        name: 'Valid',
        themeGroupId: 'collection-valid',
        tokenSetStatuses: [{ tokenSetId: 'set-valid', status: 'enabled' }],
      },
    ],
    themeGroups: [
      {
        id: 'collection-broken',
        name: 'Theme',
        themeIds: ['mode-broken'],
      },
      {
        id: 'collection-valid',
        name: 'Theme',
        themeIds: ['mode-valid'],
      },
    ],
    activeThemes: [
      { themeGroupId: 'collection-broken', themeId: 'mode-broken' },
      { themeGroupId: 'collection-valid', themeId: 'mode-valid' },
    ],
  });
  const malformed = {
    ...bundle,
    themes: bundle.themes.map((mode) =>
      mode.id === 'mode-broken'
        ? {
            ...mode,
            tokenSetStatuses: [
              ...mode.tokenSetStatuses,
              { tokenSetId: 'missing-set', status: 'disabled' as const },
            ],
          }
        : mode,
    ),
    themeGroups: bundle.themeGroups.map((collection) =>
      collection.id === 'collection-broken'
        ? { ...collection, themeIds: [...collection.themeIds, 'missing-mode'] }
        : collection,
    ),
  };
  return { snapshot, malformed };
}

function radialCurrentSchemaFixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'radial-root'));
  graph.addNode(
    node('polygon', 'polygon', {
      radialShape: { pointCount: 7 },
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: POLYGON_IMAGE_RESOURCE_ID,
              scaleMode: 'fill',
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
      valueSources: {
        sources: { 'transform:width': { source: '{radial.polygonPoints}' } },
      },
    }),
    'radial-root',
  );
  graph.addNode(
    node('star', 'star', {
      radialShape: { pointCount: 9, innerRatio: 0.35 },
      strokes: {
        strokes: [
          {
            paint: {
              type: 'image',
              imageHash: STAR_IMAGE_RESOURCE_ID,
              scaleMode: 'fit',
            },
            weight: uniformValue(1),
            opacity: 1,
            position: 'inside',
            visible: true,
          },
        ],
      },
      valueSources: {
        sources: { 'transform:width': { source: '{radial.starRatio}' } },
      },
    }),
    'radial-root',
  );
  graph.addNode(node('ellipse', 'ellipse-control'), 'radial-root');

  return {
    snapshot: encodeNativeSceneSnapshot(graph, ['radial-root']),
    bundle: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [
        {
          id: STAR_IMAGE_RESOURCE_ID,
          mimeType: 'image/png',
          width: 20,
          height: 20,
          bytes: [2],
        },
        {
          id: POLYGON_IMAGE_RESOURCE_ID,
          mimeType: 'image/png',
          width: 10,
          height: 10,
          bytes: [1],
        },
      ],
      tokenSets: [
        {
          id: 'radial-set',
          name: 'Radial controls',
          tokens: {
            'radial.polygonPoints': {
              name: 'Polygon points',
              type: 'number',
              value: { type: 'number', source: '7' },
            },
            'radial.starRatio': {
              name: 'Star ratio',
              type: 'number',
              value: { type: 'number', source: '0.35' },
            },
          },
        },
      ],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
  };
}

function expectOrdinaryGraphFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  if (ArrayBuffer.isView(value)) return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value as Record<string, unknown>)) {
    expectOrdinaryGraphFrozen(child);
  }
}

function highCardinalityMissingImageFixture(referenceCount: number) {
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('frame', 'work-root'));
  for (let index = 0; index < referenceCount; index += 1) {
    const text = node('text', `work-${index}`, {
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: (index + 1).toString(16).padStart(40, '0'),
              scaleMode: 'fill',
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Shared font', marks: [] }] },
    ]);
    graph.addNode(text, 'work-root');
  }
  return {
    snapshot: encodeNativeSceneSnapshot(graph, ['work-root']),
    bundle: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: 'shared-font',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          bytes: [1, 2, 3],
        },
      ],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
  };
}

describe('collectSceneResources', () => {
  it('W1 reuses the codec closure for selected roots and canonicalizes set-like output', () => {
    // Mutations caught: traverse snapshot.rootIds or preserve selection iteration order.
    const snapshot = selectedRootFixture();
    const bundle = emptyBundle();

    const onlyA: CollectedSceneResourcesV1 =
      rendererPublicApi.collectSceneResources(snapshot, bundle, {
        rootIds: ['root-a'],
      });
    expect(onlyA.nodeIds).toEqual([
      'child-a',
      'component-a',
      'component-a-variant',
      'instance-a',
      'root-a',
    ]);
    expect(onlyA.resources).toEqual(emptyBundle());
    expect(onlyA.requiredResources).toEqual([]);
    expect(onlyA.diagnostics).toEqual([]);

    const bothAB = collectSceneResources(snapshot, bundle, {
      rootIds: ['root-a', 'root-b'],
    });
    const bothBA = collectSceneResources(snapshot, bundle, {
      rootIds: ['root-b', 'root-a'],
    });
    expect(bothBA).toEqual(bothAB);
    expect(bothAB.nodeIds).toEqual([
      'child-a',
      'child-b',
      'component-a',
      'component-a-variant',
      'component-b',
      'component-b-variant',
      'instance-a',
      'instance-b',
      'root-a',
      'root-b',
    ]);
  });

  it('W2 collects default/marked fonts plus node/fill/stroke images exactly once', () => {
    // Mutations caught: skip defaults/empty-family inheritance, choose the high
    // font id, omit an image surface, duplicate repeated paints, or reorder DTOs.
    const { snapshot, bundle } = fontImageFixture();
    const result = collectSceneResources(snapshot, bundle, {
      rootIds: ['root'],
    });
    const selectedFontIds = ['a-custom', 'font-inter-400', 'font-inter-500'];
    const selectedImageIds = [
      NODE_IMAGE_RESOURCE_ID,
      FILL_IMAGE_RESOURCE_ID,
      STROKE_IMAGE_RESOURCE_ID,
    ];

    expect(result.resources.fonts.map(({ id }) => id)).toEqual(
      [...selectedFontIds].sort(),
    );
    expect(result.resources.images.map(({ id }) => id)).toEqual(
      selectedImageIds,
    );
    expect(result.resources.tokenSets).toEqual([]);
    expect(result.resources.themes).toEqual([]);
    expect(result.resources.themeGroups).toEqual([]);
    expect(result.resources.activeThemes).toEqual([]);

    const fontById = new Map(bundle.fonts.map((font) => [font.id, font]));
    const imageById = new Map(bundle.images.map((image) => [image.id, image]));
    expect(result.requiredResources).toEqual([
      ...selectedFontIds.map((id) => {
        const font = fontById.get(id)!;
        return {
          kind: 'font' as const,
          id,
          contentHash: font.contentHash,
          byteLength: font.bytes.length,
          family: font.family,
          weight: font.weight,
          style: font.style,
          ...(font.subsetTag === undefined
            ? {}
            : { subsetTag: font.subsetTag }),
        };
      }),
      ...selectedImageIds.map((id) => {
        const image = imageById.get(id)!;
        return {
          kind: 'image' as const,
          id,
          contentHash: image.contentHash,
          byteLength: image.bytes.length,
          mimeType: image.mimeType,
          declaredWidth: image.width,
          declaredHeight: image.height,
        };
      }),
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it('keeps owned and detached duplicate-font tie-breaking identical while only the owned path reuses codec bytes', () => {
    const { snapshot, bundle } = fontImageFixture();
    const selection = { rootIds: ['root'] };

    const detached = collectSceneResources(snapshot, bundle, selection);
    const owned = collectOwnedSceneResources(snapshot, bundle, selection);

    expect(owned.resources).toEqual(detached.resources);
    expect(owned.requiredResources).toEqual(detached.requiredResources);
    expect(owned.diagnostics).toEqual(detached.diagnostics);
    expect(owned.resources.fonts.map(({ id }) => id)).toContain('a-custom');
    expect(owned.resources.fonts.map(({ id }) => id)).not.toContain('z-custom');
    for (const resource of owned.resources.fonts) {
      const input = bundle.fonts.find(({ id }) => id === resource.id)!;
      const detachedResource = detached.resources.fonts.find(
        ({ id }) => id === resource.id,
      )!;
      expect(resource).toBe(input);
      expect(resource.bytes).toBe(input.bytes);
      expect(detachedResource).not.toBe(input);
      expect(detachedResource.bytes).not.toBe(input.bytes);
    }
    for (const resource of owned.resources.images) {
      const input = bundle.images.find(({ id }) => id === resource.id)!;
      const detachedResource = detached.resources.images.find(
        ({ id }) => id === resource.id,
      )!;
      expect(resource).toBe(input);
      expect(resource.bytes).toBe(input.bytes);
      expect(detachedResource).not.toBe(input);
      expect(detachedResource.bytes).not.toBe(input.bytes);
    }
  });

  it('W3 emits collision-free, deduplicated, canonically ordered missing diagnostics', () => {
    // Mutations caught: delimiter-concatenate diagnostic identity, drop distinct
    // referrers, retain duplicate references, or change canonical field order.
    const result = collectSceneResources(
      missingDiagnosticsFixture(),
      emptyBundle(),
      { rootIds: ['root'] },
    );
    const missingFontId = JSON.stringify([
      'Missing\u0000Family',
      600,
      'italic',
    ]);

    expect(result.requiredResources).toEqual([]);
    expect(result.resources).toEqual(emptyBundle());
    expect(result.diagnostics).toEqual([
      {
        kind: 'missing-resource',
        resourceKind: 'font',
        resourceId: missingFontId,
        referencedBy: {
          kind: 'node',
          id: 'text-a',
        } satisfies SceneResourceReferenceV1,
      },
      {
        kind: 'missing-resource',
        resourceKind: 'font',
        resourceId: missingFontId,
        referencedBy: { kind: 'node', id: 'text-b' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'image',
        resourceId: MISSING_IMAGE_RESOURCE_ID,
        referencedBy: { kind: 'node', id: 'image-a' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'image',
        resourceId: MISSING_IMAGE_RESOURCE_ID,
        referencedBy: { kind: 'node', id: 'image-b' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'image',
        resourceId: 'img',
        referencedBy: { kind: 'node', id: 'node\u0000x' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'image',
        resourceId: 'img\u0000node',
        referencedBy: { kind: 'node', id: 'x' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'token',
        resourceId: 'missing.var',
        referencedBy: { kind: 'node', id: 'token-a' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'token',
        resourceId: 'missing.var',
        referencedBy: { kind: 'node', id: 'token-b' },
      },
    ] satisfies SceneResourceCollectionDiagnosticV1[]);
  });

  it('W4 inherits the codec component closure and ignores ordinary text property values', () => {
    // Mutation caught: scan all snapshot nodes or reimplement only a subset of
    // main/active/default/preferred/overridden/definition-owner dependencies.
    const result = collectSceneResources(
      componentClosureFixture(),
      emptyBundle(),
      { rootIds: ['screen'] },
    );

    expect(result.nodeIds).toEqual([
      'button-active',
      'button-default',
      'button-set',
      'default-icon',
      'default-icon-set',
      'nested-instance',
      'overridden-icon',
      'overridden-icon-set',
      'preferred-icon',
      'preferred-icon-set',
      'screen',
      'screen-instance',
    ]);
    expect(result.nodeIds).not.toContain('disconnected-root');
    expect(result.nodeIds).not.toContain('ignored-component');
  });

  it('W5 follows direct, expression, modifier, composite, text-mark, and transitive token paths', () => {
    // Mutations caught: cast ValueSource into TokenValue, omit modifier
    // color/value, skip PM tokenRef, scan only direct values, or choose one owner.
    const { snapshot, bundle } = tokenReferenceFixture();
    const result = collectSceneResources(snapshot, bundle, {
      rootIds: ['root'],
    });

    expect(result.resources.tokenSets.map(({ id }) => id)).toEqual([
      'set-composite',
      'set-deps',
      'set-middle',
      'set-root-a',
      'set-root-b',
      'set-start',
    ]);
    expect(result.resources.themes).toEqual([]);
    expect(result.resources.themeGroups).toEqual([]);
    expect(result.resources.activeThemes).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it('W5 closes sets, modes, collections, active modes, overrides, and transitive misses', () => {
    // Mutations caught: omit either direction of set↔mode↔collection closure,
    // copy all active modes, accept missing overrides, or blame a node for a
    // token-to-token miss.
    const { snapshot, bundle } = tokenThemeFixture();
    const result = collectSceneResources(snapshot, bundle, {
      rootIds: ['root'],
    });

    expect(result.resources.tokenSets.map(({ id }) => id)).toEqual([
      'set-disabled',
      'set-extra',
      'set-theme-a',
      'set-theme-b',
    ]);
    expect(result.resources.themes.map(({ id }) => id)).toEqual([
      'mode-dark',
      'mode-light',
      'mode-secondary',
    ]);
    expect(result.resources.themeGroups.map(({ id }) => id)).toEqual([
      'collection-secondary',
      'collection-theme',
    ]);
    expect(
      result.resources.activeThemes.map(
        ({ themeGroupId, themeId }) => `${themeGroupId}:${themeId}`,
      ),
    ).toEqual([
      'collection-secondary:mode-secondary',
      'collection-theme:mode-light',
    ]);
    // Sorted by `resourceKind` then `referencedBy`, so the canonical spellings
    // order 'theme' < 'theme-group' < 'token'.
    expect(result.diagnostics).toEqual([
      {
        kind: 'missing-resource',
        resourceKind: 'theme',
        resourceId: 'missing-mode',
        referencedBy: { kind: 'node', id: 'override-node' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'theme-group',
        resourceId: 'missing-collection',
        referencedBy: { kind: 'node', id: 'override-node' },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'token',
        resourceId: 'missing.transitive',
        referencedBy: { kind: 'token', id: 'disabled.start' },
      },
    ]);
  });

  it('W5 deterministically excludes malformed mode/collection parents before rebuilding the codec bundle', () => {
    // Mutations caught: return a selected mode with a missing set or a selected
    // collection with a missing mode and let createNativeSceneResourceBundle throw.
    const { snapshot, malformed } = malformedClosureFixture();
    const result = collectSceneResources(snapshot, malformed, {
      rootIds: ['root'],
    });

    expect(result.resources.tokenSets.map(({ id }) => id)).toEqual([
      'set-valid',
    ]);
    expect(result.resources.themes.map(({ id }) => id)).toEqual(['mode-valid']);
    expect(result.resources.themeGroups.map(({ id }) => id)).toEqual([
      'collection-valid',
    ]);
    expect(result.resources.activeThemes).toHaveLength(1);
    expect(result.resources.activeThemes[0]).toMatchObject({
      themeGroupId: 'collection-valid',
      themeId: 'mode-valid',
    });
    expect(result.diagnostics).toEqual([
      {
        kind: 'missing-resource',
        resourceKind: 'theme',
        resourceId: 'missing-mode',
        referencedBy: {
          kind: 'theme-group',
          id: 'collection-broken',
        },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'theme',
        resourceId: 'mode-broken',
        referencedBy: {
          kind: 'theme-group',
          id: 'collection-broken',
        },
      },
      {
        kind: 'missing-resource',
        resourceKind: 'token-set',
        resourceId: 'missing-set',
        referencedBy: { kind: 'theme', id: 'mode-broken' },
      },
    ]);
  });

  it('W5 diagnoses a globally existing override mode outside its collection', () => {
    // Mutation caught: validate an override mode only against the global mode
    // index instead of the referenced collection's themeIds membership.
    const { snapshot, bundle } = overrideModeMembershipMismatchFixture();
    const result = collectSceneResources(snapshot, bundle, {
      rootIds: ['override-membership-root'],
    });

    expect(result.resources.themes.map(({ id }) => id)).toEqual([
      'mode-a',
      'mode-b',
    ]);
    expect(result.diagnostics).toEqual([
      {
        kind: 'missing-resource',
        resourceKind: 'theme',
        resourceId: 'mode-b',
        referencedBy: { kind: 'node', id: 'override-membership-root' },
      },
    ]);
  });

  it('collectSceneResources includes referenced program definitions once', () => {
    const programDef = (id: string) => ({
      id,
      name: id,
      role: 'fill' as const,
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
    });
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'root'));
    graph.addNode(
      node('rect', 'a', {
        fills: {
          fills: [
            {
              paint: { type: 'program', programId: 'p1', inputs: {} },
              opacity: 1,
              visible: true,
            },
          ],
        },
        effects: {
          effects: [
            { type: 'program', programId: 'p2', inputs: {}, visible: true },
          ],
        },
      } as never),
      'root',
    );
    graph.addNode(
      node('rect', 'b', {
        fills: {
          fills: [
            {
              paint: { type: 'program', programId: 'p1', inputs: {} },
              opacity: 1,
              visible: true,
            },
          ],
        },
        effects: {
          effects: [
            {
              type: 'program',
              programId: 'missing',
              inputs: {},
              visible: true,
            },
          ],
        },
      } as never),
      'root',
    );
    const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
    const bundle = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
      programs: [programDef('p1'), programDef('p2'), programDef('unused')],
    });
    for (const collect of [collectSceneResources, collectOwnedSceneResources]) {
      const result = collect(snapshot, bundle, { rootIds: ['root'] });
      expect(result.resources.programs?.map(({ id }) => id)).toEqual([
        'p1',
        'p2',
      ]);
      expect(result.diagnostics).toEqual([
        {
          kind: 'missing-resource',
          resourceKind: 'program',
          resourceId: 'missing',
          referencedBy: { kind: 'node', id: 'b' },
        },
      ]);
    }
  });

  it('W6 exposes the exact frozen current-component traversal policy only at the deep seam', () => {
    // Mutation caught: add/remove/rename a NativeSceneNodeComponentsSnapshot key
    // without making an explicit resource traversal decision.
    expect(NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1).toEqual({
      transform: 'none',
      appearance: 'none',
      fills: 'image-program',
      strokes: 'image-program',
      effects: 'program',
      cornerRadius: 'none',
      cornerSmoothing: 'none',
      radialShape: 'none',
      children: 'none',
      layoutChild: 'none',
      constraints: 'none',
      layoutGrids: 'none',
      text: 'font-token',
      points: 'none',
      endpoints: 'none',
      image: 'image',
      path: 'none',
      exportSettings: 'none',
      behavior: 'none',
      prototype: 'none',
      componentSet: 'component-reference',
      componentVariant: 'component-reference',
      componentLayer: 'component-reference',
      instance: 'component-reference',
      instanceOverrides: 'component-reference',
      componentPropertyDefs: 'component-reference',
      componentPropertyRefs: 'component-reference',
      componentProperties: 'component-reference',
      valueSources: 'token',
      themeOverrides: 'theme',
    });
    expect(Object.isFrozen(NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1)).toBe(
      true,
    );
    expect(
      'NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1' in rendererPublicApi,
    ).toBe(false);
  });

  it('W6 collects generic resources from codec-produced polygon and star snapshots', () => {
    // Mutations caught: add polygon/star node-type dispatch that skips generic
    // fill, stroke, or value-source components; omit radial nodes from closure.
    const { snapshot, bundle } = radialCurrentSchemaFixture();
    const result = collectSceneResources(snapshot, bundle, {
      rootIds: ['radial-root'],
    });

    expect(
      snapshot.nodes.find(({ id }) => id === 'polygon')?.components,
    ).toMatchObject({ radialShape: { pointCount: 7 } });
    expect(
      snapshot.nodes.find(({ id }) => id === 'star')?.components,
    ).toMatchObject({ radialShape: { pointCount: 9, innerRatio: 0.35 } });
    expect(result.nodeIds).toEqual([
      'ellipse-control',
      'polygon',
      'radial-root',
      'star',
    ]);
    expect(result.resources.images.map(({ id }) => id)).toEqual([
      POLYGON_IMAGE_RESOURCE_ID,
      STAR_IMAGE_RESOURCE_ID,
    ]);
    expect(result.resources.tokenSets.map(({ id }) => id)).toEqual([
      'radial-set',
    ]);
    expect(
      result.requiredResources.map(({ kind, id }) => ({ kind, id })),
    ).toEqual([
      { kind: 'image', id: POLYGON_IMAGE_RESOURCE_ID },
      { kind: 'image', id: STAR_IMAGE_RESOURCE_ID },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it('W7 returns a canonical, deeply frozen, detached, deterministic result without mutating inputs', () => {
    // Mutations caught: return ad-hoc bundle DTOs, omit a freeze, retain an input
    // array/entry, mutate input data, or make repeated collection nondeterministic.
    const fontImage = fontImageFixture();
    const tokenTheme = tokenThemeFixture();
    const fontImageBefore = JSON.stringify(fontImage);
    const tokenThemeBefore = JSON.stringify(tokenTheme);

    const fontImageResult = collectSceneResources(
      fontImage.snapshot,
      fontImage.bundle,
      { rootIds: ['root'] },
    );
    const tokenThemeResult = collectSceneResources(
      tokenTheme.snapshot,
      tokenTheme.bundle,
      { rootIds: ['root'] },
    );
    const repeat = collectSceneResources(
      tokenTheme.snapshot,
      tokenTheme.bundle,
      { rootIds: ['root'] },
    );

    expect(decodeNativeSceneResourceBundle(fontImageResult.resources)).toEqual(
      fontImageResult.resources,
    );
    expect(decodeNativeSceneResourceBundle(tokenThemeResult.resources)).toEqual(
      tokenThemeResult.resources,
    );
    expect(
      canonicalizeNativeSceneResourceBundle(tokenThemeResult.resources),
    ).toBe(canonicalizeNativeSceneResourceBundle(repeat.resources));
    expect(repeat).toEqual(tokenThemeResult);
    expect(repeat).not.toBe(tokenThemeResult);
    expectOrdinaryGraphFrozen(fontImageResult);
    expectOrdinaryGraphFrozen(tokenThemeResult);

    expect(JSON.stringify(fontImage)).toBe(fontImageBefore);
    expect(JSON.stringify(tokenTheme)).toBe(tokenThemeBefore);
    expect(fontImageResult.resources.fonts).not.toBe(fontImage.bundle.fonts);
    expect(fontImageResult.resources.images).not.toBe(fontImage.bundle.images);
    expect(fontImageResult.resources.fonts[0]).not.toBe(
      fontImage.bundle.fonts.find(
        ({ id }) => id === fontImageResult.resources.fonts[0]?.id,
      ),
    );
    expect(fontImageResult.resources.images[0]).not.toBe(
      fontImage.bundle.images.find(
        ({ id }) => id === fontImageResult.resources.images[0]?.id,
      ),
    );
    expect(tokenThemeResult.resources.tokenSets).not.toBe(
      tokenTheme.bundle.tokenSets,
    );
    expect(tokenThemeResult.resources.themes).not.toBe(
      tokenTheme.bundle.themes,
    );
    expect(tokenThemeResult.resources.themeGroups).not.toBe(
      tokenTheme.bundle.themeGroups,
    );
    expect(tokenThemeResult.resources.activeThemes).not.toBe(
      tokenTheme.bundle.activeThemes,
    );
    expect(tokenThemeResult.resources.tokenSets[0]).not.toBe(
      tokenTheme.bundle.tokenSets.find(
        ({ id }) => id === tokenThemeResult.resources.tokenSets[0]?.id,
      ),
    );
    expect(tokenThemeResult.resources.themes[0]).not.toBe(
      tokenTheme.bundle.themes.find(
        ({ id }) => id === tokenThemeResult.resources.themes[0]?.id,
      ),
    );
    expect(tokenThemeResult.resources.themeGroups[0]).not.toBe(
      tokenTheme.bundle.themeGroups.find(
        ({ id }) => id === tokenThemeResult.resources.themeGroups[0]?.id,
      ),
    );
    expect(tokenThemeResult.resources.activeThemes[0]).not.toBe(
      tokenTheme.bundle.activeThemes.find(
        ({ themeGroupId, themeId }) =>
          themeGroupId ===
            tokenThemeResult.resources.activeThemes[0]?.themeGroupId &&
          themeId === tokenThemeResult.resources.activeThemes[0]?.themeId,
      ),
    );
  });

  it('W8 bounds reference work and resolves each unique resource key once', () => {
    // Mutations caught: restore growing-array `.some` dedup, resolve before
    // grouping, or call source getters again while producing diagnostics.
    const referenceCount = 256;
    const { snapshot, bundle } =
      highCardinalityMissingImageFixture(referenceCount);
    const originalCreateSource =
      sceneResourceSource.createFrozenSceneResourceSource;
    let fontLookupCount = 0;
    let imageLookupCount = 0;
    const sourceSpy = vi
      .spyOn(sceneResourceSource, 'createFrozenSceneResourceSource')
      .mockImplementation((input) => {
        const source = originalCreateSource(input);
        return Object.freeze({
          ...source,
          getFont: (key: sceneResourceSource.SceneFontKeyV1) => {
            fontLookupCount += 1;
            return source.getFont(key);
          },
          getImage: (id: string) => {
            imageLookupCount += 1;
            return source.getImage(id);
          },
        });
      });
    const originalSome = Array.prototype.some;
    let somePredicateCalls = 0;
    const countedSome: typeof Array.prototype.some = function (
      this: unknown[],
      predicate,
      thisArg,
    ) {
      return originalSome.call(this, (value, index, values) => {
        somePredicateCalls += 1;
        return predicate.call(thisArg, value, index, values);
      });
    };
    let result!: CollectedSceneResourcesV1;
    try {
      Array.prototype.some = countedSome;
      result = collectSceneResources(snapshot, bundle, {
        rootIds: ['work-root'],
      });
    } finally {
      Array.prototype.some = originalSome;
      sourceSpy.mockRestore();
    }

    expect
      .soft(somePredicateCalls)
      .toBeLessThanOrEqual(referenceCount * 50 + 100);
    expect.soft(fontLookupCount).toBe(1);
    expect.soft(imageLookupCount).toBe(referenceCount);
    expect(result.resources.fonts.map(({ id }) => id)).toEqual(['shared-font']);
    expect(result.resources.images).toEqual([]);
    expect(result.requiredResources).toHaveLength(1);
    expect(result.diagnostics).toHaveLength(referenceCount);
  });
});

it('includes image bytes referenced only by a text range Fill in detached snapshots', () => {
  const graph = createStandaloneSceneGraph();
  const text = node('text', 'range-image');
  text.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Image glyphs',
          marks: [
            {
              type: 'fills',
              attrs: {
                value: [
                  {
                    referenceId: 'range-fill',
                    visible: true,
                    opacity: 1,
                    paint: {
                      type: 'image',
                      imageHash: FILL_IMAGE_RESOURCE_ID,
                      scaleMode: 'fill',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
  ]);
  graph.addNode(text);
  const bundle = createNativeSceneResourceBundle({
    ...emptyBundle(),
    images: [
      {
        id: FILL_IMAGE_RESOURCE_ID,
        mimeType: 'image/png',
        width: 1,
        height: 1,
        bytes: [21],
      },
    ],
  });
  const result = collectSceneResources(
    encodeNativeSceneSnapshot(graph, [text.id]),
    bundle,
    { rootIds: [text.id] },
  );
  expect(result.resources.images.map((image) => image.id)).toEqual([
    FILL_IMAGE_RESOURCE_ID,
  ]);
  expect(result.requiredResources).toContainEqual(
    expect.objectContaining({ kind: 'image', id: FILL_IMAGE_RESOURCE_ID }),
  );
});

it('retains all physical subsets of a referenced font tuple through v2 resource collection', async () => {
  const graph = createStandaloneSceneGraph();
  const text = node('text', 'polish');
  text.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'SIŁA ZAŻÓŁĆ',
          marks: [
            { type: 'fontFamily', attrs: { value: 'Anton' } },
            { type: 'fontWeight', attrs: { value: 400 } },
          ],
        },
      ],
    },
  ]);
  graph.addNode(text);
  const snapshot = encodeNativeSceneSnapshot(graph, ['polish']);
  const bundle = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: ['latin', 'latin-ext'].map((subsetTag, index) => ({
      id: `anton-${subsetTag}`,
      family: 'Anton',
      weight: 400,
      style: 'normal' as const,
      subsetTag,
      bytes: [index + 1],
    })),
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  for (const collect of [collectSceneResources, collectOwnedSceneResources]) {
    const result = collect(snapshot, bundle, { rootIds: ['polish'] });
    expect(
      result.requiredResources
        .filter((resource) => resource.kind === 'font')
        .map((resource) => resource.id)
        .sort(),
    ).toEqual(['anton-latin', 'anton-latin-ext']);
    const decoder = createCandidateResourceDecoder({
      createFontFace: () => ({ load: async () => undefined }),
    });
    try {
      const decoded = await decoder.decode({
        graph,
        source: sceneResourceSource.createFrozenSceneResourceSource(
          result.resources,
        ),
        requiredResources: result.requiredResources,
        signal: new AbortController().signal,
        remainingMs: 1000,
      });
      expect(decoded.fonts.map((face) => face.subsetTag).sort()).toEqual([
        'latin',
        'latin-ext',
      ]);
      expect(
        decoded.acknowledgements.every((entry) => entry.status === 'ready'),
      ).toBe(true);
    } finally {
      decoder.dispose();
    }
  }
});
