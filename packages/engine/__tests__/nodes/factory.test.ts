import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import {
  createNode,
  createImageNode,
  type CreateNodeInit,
  type CreateNodeOptions,
} from '../../src/nodes/factory';
import type { NodeType } from '../../src/nodes/types';
import { createTestNode } from '../../src/testing';
import { setIdGenerator } from '@repo/shared';
import { hasComponent } from '../../src/nodes/guards';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '../../src/nodes/text/textCreationProperties';
import {
  getCreationDefinitionByType,
  getNodeDefaultsDefinition,
  resolveCreationPropertiesForType,
} from '../../src/nodes/typeConfig/accessors';

// Enumerated via a `satisfies Record<NodeType, true>` so adding a NodeType
// fails THIS list to compile until it's added here too — the test can never
// silently skip a new type.
const ALL_NODE_TYPES = Object.keys({
  frame: true,
  group: true,
  rect: true,
  ellipse: true,
  polygon: true,
  star: true,
  text: true,
  line: true,
  arrow: true,
  image: true,
  path: true,
  slice: true,
  section: true,
} satisfies Record<NodeType, true>) as NodeType[];

const EXPLICIT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};

describe('createNode', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  it('defaults a missing transform at the dynamic boundary', () => {
    expect(
      createNode('rect', {} as CreateNodeInit).components.transform,
    ).toEqual(EXPLICIT_TRANSFORM);
  });

  it('does not treat inherited transform fields as partial overrides', () => {
    const inheritedTransform = Object.create({
      ...EXPLICIT_TRANSFORM,
      x: 42,
      width: 24,
    }) as typeof EXPLICIT_TRANSFORM;

    expect(
      createNode('rect', { transform: inheritedTransform }).components
        .transform,
    ).toEqual(EXPLICIT_TRANSFORM);
  });

  it('does not treat non-enumerable transform fields as partial overrides', () => {
    const transform = { ...EXPLICIT_TRANSFORM };
    Object.defineProperty(transform, 'width', {
      value: 24,
      enumerable: false,
    });

    expect(createNode('rect', { transform }).components.transform).toEqual(
      EXPLICIT_TRANSFORM,
    );
  });

  it('reads a changing required transform getter exactly once', () => {
    let reads = 0;
    const transform = { ...EXPLICIT_TRANSFORM };
    Object.defineProperty(transform, 'x', {
      enumerable: true,
      get: () => {
        reads += 1;
        return reads === 1 ? 12 : Number.NaN;
      },
    });

    const node = createNode('rect', { transform });

    expect(reads).toBe(1);
    expect(node.components.transform.x).toBe(12);
    expect(Number.isFinite(node.components.transform.x)).toBe(true);
  });

  it('rejects the first invalid required transform getter value after one read', () => {
    let reads = 0;
    const transform = { ...EXPLICIT_TRANSFORM };
    Object.defineProperty(transform, 'x', {
      enumerable: true,
      get: () => {
        reads += 1;
        return reads === 1 ? Number.NaN : 12;
      },
    });

    expect(() => createNode('rect', { transform })).toThrow(/finite/i);
    expect(reads).toBe(1);
  });

  it.each([null, 1, 'true', {}])(
    'rejects a non-boolean horizontal flip value (%j)',
    (flipHorizontal) => {
      expect(() =>
        createNode('rect', {
          transform: {
            ...EXPLICIT_TRANSFORM,
            flipHorizontal,
          } as unknown as typeof EXPLICIT_TRANSFORM,
        }),
      ).toThrow(/flipHorizontal.*boolean/i);
    },
  );

  it('reads a changing horizontal flip getter exactly once', () => {
    let reads = 0;
    const transform = { ...EXPLICIT_TRANSFORM };
    Object.defineProperty(transform, 'flipHorizontal', {
      enumerable: true,
      get: () => {
        reads += 1;
        return reads === 1 ? true : 'invalid';
      },
    });

    const node = createNode('rect', {
      transform: transform as typeof transform & {
        flipHorizontal: boolean;
      },
    });

    expect(reads).toBe(1);
    expect(node.components.transform.flipHorizontal).toBe(true);
  });

  it('rejects the first invalid horizontal flip getter value after one read', () => {
    let reads = 0;
    const transform = { ...EXPLICIT_TRANSFORM };
    Object.defineProperty(transform, 'flipHorizontal', {
      enumerable: true,
      get: () => {
        reads += 1;
        return reads === 1 ? 'invalid' : true;
      },
    });

    expect(() =>
      createNode('rect', {
        transform: transform as typeof transform & {
          flipHorizontal: boolean;
        },
      }),
    ).toThrow(/flipHorizontal.*boolean/i);
    expect(reads).toBe(1);
  });

  it.each([
    ['x', Number.NaN],
    ['x', Number.POSITIVE_INFINITY],
    ['y', Number.NEGATIVE_INFINITY],
    ['width', Number.NaN],
    ['height', Number.POSITIVE_INFINITY],
    ['rotation', Number.NEGATIVE_INFINITY],
  ] as const)('rejects a non-finite %s transform value', (field, value) => {
    expect(() =>
      createNode('rect', {
        transform: { ...EXPLICIT_TRANSFORM, [field]: value },
      }),
    ).toThrow(/finite/i);
  });

  it.each([
    ['width', -1],
    ['height', -1],
  ] as const)('rejects a negative %s transform value', (field, value) => {
    expect(() =>
      createNode('rect', {
        transform: { ...EXPLICIT_TRANSFORM, [field]: value },
      }),
    ).toThrow(/non-negative/i);
  });

  it('allows zero width and height for deliberate draft geometry', () => {
    const rect = createNode('rect', {
      transform: { ...EXPLICIT_TRANSFORM, width: 0, height: 0 },
    });
    const text = createNode('text', {
      transform: { ...EXPLICIT_TRANSFORM, width: 0, height: 0 },
    });

    expect(rect.components.transform).toMatchObject({ width: 0, height: 0 });
    expect(text.components.transform).toMatchObject({ width: 0, height: 0 });
  });

  it('preserves an explicit transform while applying fresh defaults', () => {
    const transform = {
      x: 12,
      y: 34,
      width: 56,
      height: 78,
      rotation: 90,
      flipHorizontal: true,
    };
    const node = createNode('rect', {
      transform,
      appearance: { opacity: 0.5 },
    });

    expect(node.components.transform).toEqual(transform);
    expect(node.components.appearance).toEqual({
      opacity: 0.5,
      visible: true,
      locked: false,
      blendMode: 'normal',
    });
    expect(hasComponent(node, 'fills')).toBe(true);
    expect(hasComponent(node, 'cornerRadius')).toBe(true);
  });

  it.each(['rect', 'ellipse', 'polygon', 'star'] as const)(
    'creates a %s with the default element gray',
    (type) => {
      const node = createNode(type);

      expect(node.components.fills?.fills[0]?.paint).toEqual({
        type: 'solid',
        color: {
          r: 196 / 255,
          g: 196 / 255,
          b: 196 / 255,
          a: 1,
        },
      });
    },
  );

  it('copies transform values into canonical own enumerable fields', () => {
    const source = {
      x: 12,
      y: 34,
      width: 56,
      height: 78,
      rotation: 90,
      flipHorizontal: false,
      unexpected: 'discard me',
    };
    const node = createNode('rect', {
      transform: source,
    });
    const transform = node.components.transform;

    expect(Object.keys(transform)).toEqual([
      'x',
      'y',
      'width',
      'height',
      'rotation',
      'flipHorizontal',
    ]);
    expect(
      Object.keys(transform).every((field) =>
        Object.prototype.hasOwnProperty.call(transform, field),
      ),
    ).toBe(true);

    source.x = 999;
    source.flipHorizontal = true;
    source.unexpected = 'mutated';

    expect(transform).toEqual({
      x: 12,
      y: 34,
      width: 56,
      height: 78,
      rotation: 90,
      flipHorizontal: false,
    });
  });

  it('creates a rect with default components', () => {
    const node = createNode('rect', {
      transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 },
    });
    expect(node.id).toBe('test_1');
    expect(node.type).toBe('rect');
    expect(node.components.transform).toEqual({
      x: 10,
      y: 20,
      width: 50,
      height: 50,
      rotation: 0,
    });
    expect(hasComponent(node, 'fills')).toBe(true);
    expect(hasComponent(node, 'cornerRadius')).toBe(true);
    expect(hasComponent(node, 'children')).toBe(false);
  });

  it('creates a frame with children component', () => {
    const node = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(hasComponent(node, 'children')).toBe(true);
    if (hasComponent(node, 'children')) {
      expect(node.components.children.clipContent).toBe(true);
    }
  });

  it('creates a text with text component', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(hasComponent(node, 'text')).toBe(true);
    if (hasComponent(node, 'text')) {
      // doc must be a Y.XmlFragment (not just a truthy value)
      expect(node.components.text.doc).toBeInstanceOf(Y.XmlFragment);

      // createInitialTextDoc seeds one paragraph with the preset's attrs
      // (textAlign: 'left', paragraphSpacing: 0) and no text content
      const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
      expect(json.content).toHaveLength(1);
      const paragraph = json.content[0];
      expect(paragraph.type).toBe('paragraph');
      expect(paragraph.attrs?.textAlign).toBe('left');
      expect(paragraph.attrs?.paragraphSpacing).toBe(0);
    }
  });

  it('creates a text node with autoResize default', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 24, rotation: 0 },
    });
    expect(node.components.text).toBeDefined();
    expect(node.components.text!.autoResize).toBe('auto-both');
  });

  it('creates a text node with new container fields defaulted from preset', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.text).toBeDefined();
    const t = node.components.text!;
    expect(t.textTruncation).toBe('none');
    expect(t.maxLines).toBeNull();
    expect(t.leadingTrim).toBe('none');
    expect(t.hangingPunctuation).toBe(false);
    expect(t.hangingList).toBe(false);
    expect(t.verticalAlign).toBe('top');
  });

  it('applies explicit text creation properties without replacing non-sticky preset fields', () => {
    const node = createNode(
      'text',
      { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          horizontalAlignment: 'right',
          verticalAlignment: 'bottom',
        },
      },
    );
    const text = node.components.text;
    if (!text) throw new Error('text component missing');
    const json = yXmlFragmentToProsemirrorJSON(text.doc);

    expect(json.content[0].attrs?.textAlign).toBe('right');
    expect(text.verticalAlign).toBe('bottom');
    expect(text.autoResize).toBe('auto-both');
    expect(text.textTruncation).toBe('none');
    expect(text.leadingTrim).toBe('none');
  });

  it('creates initial plain text with explicit creation properties', () => {
    const node = createNode(
      'text',
      { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      {
        content: { textContent: 'Pasted' },
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 30,
          fontWeight: 700,
          horizontalAlignment: 'right',
        },
      },
    );
    const text = node.components.text;
    if (!text) throw new Error('text component missing');
    const paragraph = yXmlFragmentToProsemirrorJSON(text.doc).content[0];
    expect(paragraph.attrs?.textAlign).toBe('right');
    expect(paragraph.content[0].text).toBe('Pasted');
    expect(paragraph.content[0].marks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'fontSize',
          attrs: expect.objectContaining({ value: 30 }),
        }),
        expect.objectContaining({
          type: 'fontWeight',
          attrs: expect.objectContaining({ value: 700 }),
        }),
      ]),
    );
  });

  it('keeps creation definitions purely declarative', () => {
    for (const type of ALL_NODE_TYPES) {
      expect(Object.keys(getCreationDefinitionByType(type)).sort()).toEqual([
        'interaction',
        'propertyMemory',
      ]);
    }
  });

  it('opts frames and sections into capturing contained siblings during drag creation', () => {
    for (const type of ALL_NODE_TYPES) {
      const interaction = getCreationDefinitionByType(type).interaction;
      expect(
        Boolean(
          interaction &&
          interaction.kind !== 'asset-placement' &&
          interaction.drag.captureContainedSiblings,
        ),
      ).toBe(type === 'frame' || type === 'section');
    }
  });

  it('resolves null or the configured baseline outside the creation config', () => {
    expect(resolveCreationPropertiesForType('rect', undefined)).toBeNull();
    expect(resolveCreationPropertiesForType('text', undefined)).toBe(
      DEFAULT_TEXT_CREATION_PROPERTIES,
    );
  });

  it('rejects content that the dynamic node type does not support', () => {
    const createAtDynamicBoundary = (
      type: NodeType,
      options: CreateNodeOptions<NodeType>,
    ) => createNode(type, { transform: EXPLICIT_TRANSFORM }, options);

    expect(() =>
      createAtDynamicBoundary('rect', {
        content: { textContent: 'must not be ignored' },
      }),
    ).toThrow(/content.*rect/i);
  });

  it('accepts supported content at the dynamic node-type boundary', () => {
    const createAtDynamicBoundary = (
      type: NodeType,
      options: CreateNodeOptions<NodeType>,
    ) => createNode(type, { transform: EXPLICIT_TRANSFORM }, options);

    const text = createAtDynamicBoundary('text', {
      content: { textContent: 'Pasted' },
    });

    expect(
      yXmlFragmentToProsemirrorJSON(text.components.text!.doc),
    ).toMatchObject({
      content: [{ content: [{ text: 'Pasted' }] }],
    });
  });

  it('creates a line with points and strokes', () => {
    const node = createNode('line', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(hasComponent(node, 'points')).toBe(true);
    expect(hasComponent(node, 'strokes')).toBe(true);
    expect(hasComponent(node, 'fills')).toBe(false);
  });

  it('creates an arrow with arrowheads', () => {
    const node = createNode('arrow', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(hasComponent(node, 'arrowheads')).toBe(true);
    if (hasComponent(node, 'arrowheads')) {
      expect(node.components.arrowheads.endArrowhead).toBe('arrow');
    }
  });

  it('applies transform overrides', () => {
    const node = createNode('rect', {
      transform: { x: 100, y: 200, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);
    expect(node.components.transform.width).toBe(100);
  });

  it('creates a path with path, strokes, fills, and effects components', () => {
    const node = createNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.type).toBe('path');
    expect(hasComponent(node, 'path')).toBe(true);
    expect(hasComponent(node, 'strokes')).toBe(true);
    expect(hasComponent(node, 'fills')).toBe(true);
    expect(hasComponent(node, 'effects')).toBe(true);
    expect(hasComponent(node, 'points')).toBe(false);
    if (hasComponent(node, 'path')) {
      expect(node.components.path.subPaths).toEqual([]);
      expect(node.components.path.fillRule).toBe('nonzero');
    }
  });

  it('applies component overrides', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    if (hasComponent(node, 'fills')) {
      expect(node.components.fills.fills[0]?.paint).toMatchObject({
        type: 'solid',
        color: { r: 1, g: 0, b: 0, a: 1 },
      });
    }
  });
});

describe('createTestNode', () => {
  it('supplies a complete test-only transform', () => {
    const node = createTestNode('rect');

    expect(node.components.transform).toEqual(EXPLICIT_TRANSFORM);
  });

  it('merges transform overrides against the complete test-only transform', () => {
    const node = createTestNode('rect', {
      transform: { x: 25, height: 40, rotation: 15 },
    });

    expect(node.components.transform).toEqual({
      x: 25,
      y: 0,
      width: 100,
      height: 40,
      rotation: 15,
    });
  });
});

describe('node defaults definitions', () => {
  const transform = {
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
  };

  it('supplies current display names and excludes required components', () => {
    const expectedNames = {
      rect: 'Rectangle',
      ellipse: 'Ellipse',
      polygon: 'Polygon',
      star: 'Star',
      frame: 'Frame',
      group: 'Group',
      text: 'Text',
      line: 'Line',
      arrow: 'Arrow',
      image: 'Image',
      path: 'Path',
      slice: 'Slice',
      section: 'Section',
    } satisfies Record<NodeType, string>;

    for (const type of ALL_NODE_TYPES) {
      const definition = getNodeDefaultsDefinition(type);
      expect(definition.name).toBe(expectedNames[type]);
      const components = definition.createComponents({
        transform,
        creationProperties:
          type === 'text' ? DEFAULT_TEXT_CREATION_PROPERTIES : null,
        content: type === 'text' ? {} : undefined,
      });
      expect('transform' in components).toBe(false);
      expect('appearance' in components).toBe(false);
    }
  });

  it('creates fresh nested defaults for each call', () => {
    const definition = getNodeDefaultsDefinition('rect');
    const context = {
      transform,
      creationProperties: null,
      content: undefined,
    } as const;
    const first = definition.createComponents(context);
    const second = definition.createComponents(context);

    expect(first).not.toBe(second);
    expect(first.fills).not.toBe(second.fills);
    expect(first.fills?.fills).not.toBe(second.fills?.fills);
  });

  it('derives linear points from the supplied transform', () => {
    const components = getNodeDefaultsDefinition('line').createComponents({
      transform: { ...transform, width: 240, height: 80 },
      creationProperties: null,
      content: undefined,
    });

    expect(components.points?.points).toEqual([
      [0, 40],
      [240, 40],
    ]);
  });

  it('lets explicit points override transform-derived linear defaults', () => {
    const points = {
      points: [
        [10, 20],
        [90, 70],
      ] as [number, number][],
    };
    const node = createNode('line', {
      transform: { width: 240, height: 80, x: 0, y: 0, rotation: 0 },
      points,
    });

    expect(node.components.points).toEqual(points);
  });

  it('creates a fresh Y.XmlFragment for each text call', () => {
    const definition = getNodeDefaultsDefinition('text');
    const context = {
      transform,
      creationProperties: DEFAULT_TEXT_CREATION_PROPERTIES,
      content: {},
    } as const;
    const first = definition.createComponents(context);
    const second = definition.createComponents(context);

    expect(first.text?.doc).toBeInstanceOf(Y.XmlFragment);
    expect(second.text?.doc).toBeInstanceOf(Y.XmlFragment);
    expect(first.text?.doc).not.toBe(second.text?.doc);
  });

  it('keeps the group defaults byte-identical (container discriminator, no box)', () => {
    const defaults = getNodeDefaultsDefinition('group').createComponents({
      transform,
      creationProperties: null,
      content: undefined,
    });
    expect(defaults).toEqual({
      children: { clipContent: false, flexLayout: undefined },
      effects: { effects: [] },
    });
    // A group has no paint box, but owns subtree-composited effects.
    expect(defaults.fills).toBeUndefined();
    expect(defaults.strokes).toBeUndefined();
    expect(defaults.cornerRadius).toBeUndefined();
    expect(defaults.effects).toEqual({ effects: [] });
  });
});

describe('createImageNode', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `img_${++counter}`);
  });

  it('creates an image node sized proportionally', () => {
    const node = createImageNode('http://img.png', 800, 400, 50, 50, 400);
    expect(node.type).toBe('image');
    expect(node.components.transform.width).toBe(400);
    expect(node.components.transform.height).toBe(200);
    expect(node.components.transform.x).toBe(50 - 200);
    expect(node.components.transform.y).toBe(50 - 100);
    if (hasComponent(node, 'image')) {
      expect(node.components.image.src).toBe('http://img.png');
    }
  });

  it('handles portrait images', () => {
    const node = createImageNode('p.png', 400, 800, 0, 0, 400);
    expect(node.components.transform.width).toBe(200);
    expect(node.components.transform.height).toBe(400);
  });
});

describe('createNode("slice")', () => {
  it('creates a slice with only transform + appearance components', () => {
    const slice = createNode('slice', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    });
    expect(slice.type).toBe('slice');
    expect(slice.name).toBe('Slice');
    expect(slice.components.transform).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 0,
    });
    expect(slice.components.appearance).toEqual({
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal',
    });
    expect(slice.components.fills).toBeUndefined();
    expect(slice.components.strokes).toBeUndefined();
    expect(slice.components.cornerRadius).toBeUndefined();
    expect(slice.components.children).toBeUndefined();
    expect(slice.components.effects).toBeUndefined();
  });

  it('default parentId is null', () => {
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(slice.parentId).toBeNull();
  });
});
