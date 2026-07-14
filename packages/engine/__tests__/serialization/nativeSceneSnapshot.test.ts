import { describe, expect, it } from 'vitest';
import {
  buildTextListDocFragment,
  createNode,
  textFragmentToPmJson,
} from '../../src/nodes';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  canonicalizeNativeSceneSnapshot,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '../../src/serialization';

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

describe('NativeSceneSnapshotV1', () => {
  it('encodes and decodes an empty graph', () => {
    const graph = createStandaloneSceneGraph();
    const snapshot = encodeNativeSceneSnapshot(graph, []);

    expect(snapshot).toEqual({ schemaVersion: 1, nodes: [], rootIds: [] });
    expect(hashNativeSceneSnapshot(snapshot)).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect([...decodeNativeSceneSnapshot(snapshot).getAllNodes()]).toEqual([]);
  });

  it('preserves explicit multi-root order and nested fractional-index order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'a'));
    graph.addNode(node('frame', 'b'), null, 0);
    graph.addNode(node('rect', 'late'), 'a');
    graph.addNode(node('ellipse', 'early'), 'a', 0);

    const snapshot = encodeNativeSceneSnapshot(graph, ['a', 'b']);

    expect(snapshot.nodes.map(({ id }) => id)).toEqual([
      'a',
      'early',
      'late',
      'b',
    ]);
    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(decoded.getRootIds()).toEqual(['a', 'b']);
    expect(decoded.getChildIds('a')).toEqual(['early', 'late']);
    expect(
      decoded.getChildEntries('a').every(({ index }) => index.length > 0),
    ).toBe(true);
  });

  it('round-trips every component used by the locked capability profile', () => {
    const graph = createStandaloneSceneGraph();
    const frame = node('frame', 'frame', {
      transform: { x: 10, y: 20, width: 640, height: 480, rotation: 15 },
      appearance: { opacity: 0.75, blendMode: 'multiply' },
      fills: {
        fills: [
          {
            referenceId: 'fill-ref',
            paint: {
              type: 'linear-gradient',
              stops: [
                { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
              ],
              angle: 45,
            },
            opacity: 0.8,
            visible: true,
          },
        ],
      },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            width: 2,
            opacity: 1,
            position: 'inside',
            visible: true,
            dashPattern: [4, 2],
          },
        ],
      },
      effects: {
        effects: [
          {
            type: 'dropShadow',
            visible: true,
            radius: 12,
            spread: 2,
            offset: { x: 2, y: 4 },
            color: { r: 0, g: 0, b: 0, a: 0.25 },
          },
        ],
      },
      cornerRadius: { cornerRadius: [1, 2, 3, 4] },
      cornerSmoothing: { cornerSmoothing: 0.4 },
      children: {
        clipContent: true,
        layout: {
          mode: 'horizontal',
          primaryAxisAlign: 'space-between',
          crossAxisAlign: 'center',
          paddingTop: 8,
          paddingRight: 9,
          paddingBottom: 10,
          paddingLeft: 11,
          gap: 12,
          itemReverseZIndex: false,
          widthSizing: 'fixed',
          heightSizing: 'hug',
        },
      },
      constraints: { horizontal: 'stretch', vertical: 'center' },
      component: { isComponent: true },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'def-visible',
            name: 'Visible',
            type: 'boolean',
            defaultValue: true,
          },
          {
            id: 'def-text',
            name: 'Text',
            type: 'text',
            defaultValue: 'Frame',
          },
        ],
      },
      componentPropertyRefs: { visible: 'def-visible' },
      valueSources: {
        sources: { 'fills.fill-ref.color': { source: '{brand.primary}' } },
      },
      variableModeOverrides: { overrides: { theme: 'dark' } },
      exportSettings: {
        settings: [{ format: 'png', scale: 2, suffix: '@2x' }],
      },
    });
    graph.addNode(frame);
    graph.addNode(
      node('image', 'image', {
        image: {
          src: 'sha256:image-bytes',
          fit: 'crop',
          cropTransform: [1, 0, 0, 0, 1, 0],
        },
        layoutChild: {
          sizingAlongPrimary: 'fill',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
        },
      }),
      'frame',
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['frame']);
    const decoded = decodeNativeSceneSnapshot(snapshot);

    expect(encodeNativeSceneSnapshot(decoded, ['frame'])).toEqual(snapshot);
    expect(decoded.getNode('image')?.components.image?.src).toBe(
      'sha256:image-bytes',
    );
  });

  it('extracts and hydrates paragraphs, lists, and marks without aliasing text JSON', () => {
    const graph = createStandaloneSceneGraph();
    const text = node('text', 'text');
    text.components.text!.doc = buildTextListDocFragment(
      [
        {
          attrs: { textAlign: 'center' },
          runs: [
            {
              text: 'Title',
              marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
            },
          ],
        },
        {
          runs: [
            {
              text: 'Item',
              marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
            },
          ],
        },
      ],
      [
        { type: 'plain', level: 0 },
        { type: 'unordered', level: 0 },
      ],
    );
    graph.addNode(text);

    const snapshot = encodeNativeSceneSnapshot(graph, ['text']);
    const decoded = decodeNativeSceneSnapshot(snapshot);
    const independentlyDecoded = decodeNativeSceneSnapshot(snapshot);
    const decodedDoc = decoded.getNode('text')!.components.text!.doc;

    expect(textFragmentToPmJson(decodedDoc)).toEqual(
      snapshot.nodes[0]!.components.text!.doc,
    );
    expect(decodedDoc).not.toBe(text.components.text!.doc);
    expect(decodedDoc).not.toBe(
      independentlyDecoded.getNode('text')!.components.text!.doc,
    );
    decoded.getNode('text')!.components.transform.x = 999;
    expect(canonicalizeNativeSceneSnapshot(snapshot)).not.toContain('999');
  });

  it('includes child and referenced component-definition closure exactly once', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'screen'));
    graph.addNode(
      node('frame', 'button-set', {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'button' },
        componentPropertyDefs: {
          definitions: [
            {
              id: 'icon-swap',
              name: 'Icon',
              type: 'instanceSwap',
              defaultValue: 'default-icon-set',
            },
          ],
        },
      }),
    );
    graph.addNode(
      node('frame', 'button', { component: { isComponent: true } }),
      'button-set',
    );
    graph.addNode(node('rect', 'button-bg'), 'button');
    graph.addNode(
      node('frame', 'instance', {
        instance: {
          mainComponentId: 'button-set',
          activeVariantId: 'button',
        },
        componentProperties: { values: { 'icon-swap': 'swapped-icon-set' } },
      }),
      'screen',
    );
    graph.addNode(
      node('frame', 'default-icon-set', {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'default-icon' },
      }),
    );
    graph.addNode(
      node('frame', 'default-icon', { component: { isComponent: true } }),
      'default-icon-set',
    );
    graph.addNode(
      node('frame', 'swapped-icon-set', {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'swapped-icon' },
      }),
    );
    graph.addNode(
      node('frame', 'swapped-icon', { component: { isComponent: true } }),
      'swapped-icon-set',
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['screen']);

    expect(snapshot.rootIds).toEqual(['screen']);
    expect(snapshot.nodes.map(({ id }) => id)).toEqual([
      'screen',
      'instance',
      'button-set',
      'button',
      'button-bg',
      'default-icon-set',
      'default-icon',
      'swapped-icon-set',
      'swapped-icon',
    ]);
    expect(new Set(snapshot.nodes.map(({ id }) => id)).size).toBe(
      snapshot.nodes.length,
    );
    expect(
      snapshot.nodes.find(({ id }) => id === 'button-set')?.parentId,
    ).toBeNull();
  });

  it('rejects detached ancestors and siblings outside the exact encoded dependency closure', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'screen'));
    graph.addNode(
      node('frame', 'instance', {
        instance: { mainComponentId: 'set', activeVariantId: 'variant' },
      }),
      'screen',
    );
    graph.addNode(
      node('frame', 'set', {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'variant' },
      }),
    );
    graph.addNode(
      node('frame', 'variant', { component: { isComponent: true } }),
      'set',
    );

    const snapshot = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['screen'])),
    );
    const setIndex = snapshot.nodes.findIndex(
      ({ id }: { id: string }) => id === 'set',
    );
    snapshot.nodes[setIndex].parentId = 'extra-ancestor';
    snapshot.nodes.splice(setIndex, 0, {
      ...snapshot.nodes[0],
      id: 'extra-ancestor',
      name: 'extra-ancestor',
      parentId: null,
      components: node('frame', 'extra-ancestor').components,
    });
    snapshot.nodes.push({
      ...snapshot.nodes[0],
      id: 'extra-sibling',
      name: 'extra-sibling',
      parentId: 'extra-ancestor',
      components: node('rect', 'extra-sibling').components,
    });

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /closure|unreferenced/i,
    );
  });

  it('accepts instance values for variant axes derived from component child names', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      node('frame', 'set', {
        component: { isComponent: true },
        componentSet: { defaultVariantId: 'small' },
      }),
    );
    graph.addNode(
      node('frame', 'small', { component: { isComponent: true } }),
      'set',
    );
    graph.getNode('small')!.name = 'Size=Small';
    graph.addNode(
      node('frame', 'large', { component: { isComponent: true } }),
      'set',
    );
    graph.getNode('large')!.name = 'Size=Large';
    graph.addNode(
      node('frame', 'instance', {
        instance: { mainComponentId: 'set', activeVariantId: 'large' },
        componentProperties: { values: { 'variant:Size': 'Large' } },
      }),
    );

    const snapshot = encodeNativeSceneSnapshot(graph, ['instance']);
    expect(
      encodeNativeSceneSnapshot(
        decodeNativeSceneSnapshot(snapshot),
        snapshot.rootIds,
      ),
    ).toEqual(snapshot);
  });

  it.each([
    ['unknown version', { schemaVersion: 2, nodes: [], rootIds: [] }],
    [
      'duplicate id',
      {
        schemaVersion: 1,
        rootIds: ['a'],
        nodes: [
          {
            id: 'a',
            type: 'rect',
            name: 'a',
            parentId: null,
            components: node('rect', 'x').components,
          },
          {
            id: 'a',
            type: 'rect',
            name: 'a',
            parentId: null,
            components: node('rect', 'y').components,
          },
        ],
      },
    ],
    [
      'missing parent',
      {
        schemaVersion: 1,
        rootIds: [],
        nodes: [
          {
            id: 'a',
            type: 'rect',
            name: 'a',
            parentId: 'missing',
            components: node('rect', 'x').components,
          },
        ],
      },
    ],
  ])('rejects %s', (_label, malformed) => {
    expect(() => decodeNativeSceneSnapshot(malformed as never)).toThrow();
  });

  it('rejects unrelated detached nodes and structurally malformed components', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('rect', 'root'));
    const snapshot = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    snapshot.nodes.push({
      ...snapshot.nodes[0],
      id: 'unrelated',
      name: 'unrelated',
    });
    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(/unreferenced/i);

    const malformedFill = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    malformedFill.nodes[0].components.fills = { fills: [{}] };
    expect(() => decodeNativeSceneSnapshot(malformedFill)).toThrow(
      /paint.*required/i,
    );

    const malformedGradient = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, ['root'])),
    );
    malformedGradient.nodes[0].components.fills = {
      fills: [
        {
          paint: {
            type: 'angular-gradient',
            stops: [],
            center: { x: 0.5, y: 0.5 },
          },
          opacity: 1,
          visible: true,
        },
      ],
    };
    expect(() => decodeNativeSceneSnapshot(malformedGradient)).toThrow(
      /angle.*required/i,
    );

    const textGraph = createStandaloneSceneGraph();
    const text = node('text', 'text');
    text.components.text!.doc = buildTextListDocFragment(
      [
        {
          runs: [
            {
              text: 'Invalid style',
              marks: [{ type: 'fontStyle', attrs: { value: 'italic' } }],
            },
          ],
        },
      ],
      [],
    );
    textGraph.addNode(text);
    const malformedMark = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(textGraph, ['text'])),
    );
    malformedMark.nodes[0].components.text.doc.content[0].content[0].marks[0].attrs.value =
      'oblique';
    expect(() => decodeNativeSceneSnapshot(malformedMark)).toThrow(
      /fontStyle|value/i,
    );
  });
});
