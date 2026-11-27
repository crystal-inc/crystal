import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { cloneNode, cloneNodes } from '../../src/nodes/clone';
import { createNode } from '../../src/nodes/factory';
import { textSchema } from '../../src/nodes/text/schema';
import { setIdGenerator, uniformValue } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

/** Build a text node whose Y.XmlFragment contains the given text string. */
function makeTextNodeWithContent(text: string) {
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  // The factory seeds an empty paragraph; overwrite the fragment with real content.
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('text-doc', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  // Swap the factory's initial fragment for our seeded one.
  node.components.text!.doc = fragment;
  return { node, ydoc };
}

describe('cloneNode — stroke dash', () => {
  it('clones a dashed stroke with an INDEPENDENT dashPattern array', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: uniformValue(2),
            opacity: 1,
            position: 'center',
            visible: true,
            dashPattern: [8, 4],
            dashCap: 'round',
            dashOffset: 1,
          },
        ],
      },
    });

    const cloned = cloneNode(node, 'variant');
    const clonedStroke = cloned.components.strokes!.strokes[0]!;
    expect(clonedStroke.dashPattern).toEqual([8, 4]);
    expect(clonedStroke.dashCap).toBe('round');
    expect(clonedStroke.dashOffset).toBe(1);

    // Independent array — mutating the clone leaves the source untouched.
    clonedStroke.dashPattern![0] = 99;
    expect(node.components.strokes!.strokes[0]!.dashPattern).toEqual([8, 4]);
  });

  it('a stroke with no dashPattern clones as solid', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      },
    });
    const cloned = cloneNode(node, 'variant');
    expect(cloned.components.strokes!.strokes[0]!.dashPattern).toBeUndefined();
  });
});

describe('cloneNode — text component', () => {
  it('produces a different Y.XmlFragment instance from the original', () => {
    const { node } = makeTextNodeWithContent('Hello');
    const cloned = cloneNode(node, 'variant');

    expect(cloned.components.text).toBeDefined();
    expect(cloned.components.text!.doc).not.toBe(node.components.text!.doc);
  });

  it('cloned fragment lives in a different Y.Doc than the original', () => {
    const { node, ydoc: originalDoc } = makeTextNodeWithContent('Hello');
    const cloned = cloneNode(node, 'variant');

    // The cloned fragment's parent Y.Doc is a temp doc created inside cloneNode —
    // it must be a different instance from the one we seeded the original with.
    expect(cloned.components.text!.doc.doc).not.toBe(originalDoc);
  });

  it('cloned fragment contains the same PM JSON content as the original', () => {
    const { node } = makeTextNodeWithContent('Hello');
    const cloned = cloneNode(node, 'variant');

    const origJson = yXmlFragmentToProsemirrorJSON(node.components.text!.doc);
    const cloneJson = yXmlFragmentToProsemirrorJSON(
      cloned.components.text!.doc,
    );
    expect(cloneJson).toEqual(origJson);
  });

  it('preserves every non-doc text container field across a clone', () => {
    const { node } = makeTextNodeWithContent('Hello');
    const t = node.components.text!;
    t.autoResize = 'fixed';
    t.verticalAlign = 'middle';
    t.textTruncation = 'ending';
    t.maxLines = 3;
    t.leadingTrim = 'cap-height';
    t.hangingPunctuation = true;
    t.hangingList = true;

    const cloned = cloneNode(node, 'variant');
    const ct = cloned.components.text!;
    expect(ct.autoResize).toBe('fixed');
    expect(ct.verticalAlign).toBe('middle');
    expect(ct.textTruncation).toBe('ending');
    expect(ct.maxLines).toBe(3);
    expect(ct.leadingTrim).toBe('cap-height');
    expect(ct.hangingPunctuation).toBe(true);
    expect(ct.hangingList).toBe(true);
  });

  it('mutating the clone fragment does NOT affect the original content', () => {
    const { node } = makeTextNodeWithContent('Hello');
    const cloned = cloneNode(node, 'variant');

    // Insert a new paragraph into the clone's fragment.
    const cloneDoc = cloned.components.text!.doc;
    const extraPara = textSchema.nodes.paragraph!.create(
      null,
      textSchema.text('World'),
    );
    prosemirrorJSONToYXmlFragment(
      textSchema,
      { type: 'doc', content: [extraPara.toJSON()] },
      cloneDoc,
    );

    // Original must be unchanged.
    const origJson = yXmlFragmentToProsemirrorJSON(node.components.text!.doc);
    expect(origJson.content).toHaveLength(1);
    const firstPara = origJson.content[0];
    expect(firstPara.content?.[0]?.text).toBe('Hello');
  });

  it('clone inherits the same id as the original (caller must reassign)', () => {
    const { node } = makeTextNodeWithContent('Hi');
    const cloned = cloneNode(node, 'variant');
    expect(cloned.id).toBe(node.id);
  });

  it('does not throw when cloning a text node (no DataCloneError)', () => {
    const { node } = makeTextNodeWithContent('Safe clone');
    expect(() => cloneNode(node, 'variant')).not.toThrow();
  });

  it('copies a batch into one private document, each body independent', () => {
    const a = makeTextNodeWithContent('Alpha').node;
    const b = makeTextNodeWithContent('Beta').node;
    const [ca, cb] = cloneNodes([a, b], 'independent', (node) => node.id);
    const fa = ca!.components.text!.doc;
    const fb = cb!.components.text!.doc;
    expect(fa.doc).toBe(fb.doc);
    expect(fa.doc).not.toBe(a.components.text!.doc.doc);

    fa.doc!.transact(() => fa.delete(0, fa.length));
    expect(yXmlFragmentToProsemirrorJSON(fa).content ?? []).toHaveLength(0);
    const textOf = (fragment: Y.XmlFragment) =>
      yXmlFragmentToProsemirrorJSON(fragment).content[0].content[0].text;
    expect(textOf(fb)).toBe('Beta');
    expect(textOf(a.components.text!.doc)).toBe('Alpha');
  });
});

describe('cloneNode — non-text components unaffected', () => {
  it('clones a rect node correctly', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const cloned = cloneNode(rect, 'variant');
    expect(cloned.type).toBe('rect');
    expect(cloned.components.text).toBeUndefined();
    expect(cloned.components.transform).toEqual(rect.components.transform);
    expect(cloned.components.transform).not.toBe(rect.components.transform);
  });
});

describe('cloneNode — valueSources component', () => {
  it('deep-clones a value-source entry incl. its color modifier', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.valueSources = {
      sources: {
        'fill:ref-1:paint': {
          source: '{brand.primary}',
          modifier: { type: 'darken', value: '0.1', space: 'lch' },
        },
      },
    };

    const cloned = cloneNode(node, 'variant');
    const src = cloned.components.valueSources!.sources['fill:ref-1:paint']!;

    // Values preserved...
    expect(src.source).toBe('{brand.primary}');
    expect(src.modifier).toEqual({
      type: 'darken',
      value: '0.1',
      space: 'lch',
    });
    // ...but the modifier is a NEW object, and the sources map / entry are new.
    expect(src.modifier).not.toBe(
      node.components.valueSources!.sources['fill:ref-1:paint']!.modifier,
    );
    expect(cloned.components.valueSources).not.toBe(
      node.components.valueSources,
    );
    expect(src).not.toBe(
      node.components.valueSources!.sources['fill:ref-1:paint'],
    );
  });

  it('mutating the clone modifier does NOT leak into the original', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.valueSources = {
      sources: {
        'fill:r:paint': {
          source: '{a}',
          modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
        },
      },
    };
    const cloned = cloneNode(node, 'variant');

    (
      cloned.components.valueSources!.sources['fill:r:paint']!.modifier as {
        value: string;
      }
    ).value = '0.9';

    expect(
      node.components.valueSources!.sources['fill:r:paint']!.modifier!.value,
    ).toBe('0.5');
  });

  it('clones an image-paint fill as an independent value', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.fills = {
      fills: [
        {
          paint: { type: 'image', imageHash: 'abc', scaleMode: 'fill' },
          opacity: 1,
          visible: true,
        },
      ],
    };

    const cloned = cloneNode(node, 'variant');
    const paint = cloned.components.fills!.fills[0]!.paint;

    expect(paint).toEqual({
      type: 'image',
      imageHash: 'abc',
      scaleMode: 'fill',
    });
    expect(paint).not.toBe(node.components.fills!.fills[0]!.paint);
  });

  it('deep-clones image-paint crop and adjustments', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.fills = {
      fills: [
        {
          paint: {
            type: 'image',
            imageHash: 'abc',
            scaleMode: 'crop',
            cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
            adjustments: {
              exposure: 0.2,
              contrast: 0,
              saturation: 0,
              temperature: 0,
              tint: 0,
              highlights: 0,
              shadows: 0,
            },
          },
          opacity: 1,
          visible: true,
        },
      ],
    };
    const source = node.components.fills.fills[0]!.paint;
    const cloned = cloneNode(node, 'variant').components.fills!.fills[0]!.paint;
    if (source.type !== 'image' || cloned.type !== 'image')
      throw new Error('expected image paint');
    expect(cloned).toEqual(source);
    expect(cloned.cropTransform).not.toBe(source.cropTransform);
    expect(cloned.adjustments).not.toBe(source.adjustments);
  });
});

describe('cloneNode — exportSettings component', () => {
  it('deep-clones the settings array as a distinct array of distinct entries', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.exportSettings = {
      settings: [
        { format: 'png', scale: 2, suffix: '@2x' },
        { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
      ],
    };

    const cloned = cloneNode(node, 'variant');

    expect(cloned.components.exportSettings).toEqual({
      settings: [
        { format: 'png', scale: 2, suffix: '@2x' },
        { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
      ],
    });
    // distinct array + distinct entry objects
    expect(cloned.components.exportSettings).not.toBe(
      node.components.exportSettings,
    );
    expect(cloned.components.exportSettings!.settings).not.toBe(
      node.components.exportSettings.settings,
    );
    expect(cloned.components.exportSettings!.settings[0]).not.toBe(
      node.components.exportSettings.settings[0],
    );

    // mutating the clone must not leak into the original
    cloned.components.exportSettings!.settings[0]!.scale = 99;
    expect(node.components.exportSettings.settings[0]!.scale).toBe(2);
  });

  it('omits exportSettings when the source has none', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(
      cloneNode(node, 'variant').components.exportSettings,
    ).toBeUndefined();
  });
});

describe('cloneNode — layoutChild component', () => {
  it('deep-clones the current physical per-child layout state', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.layoutChild = {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: { min: 3 }, vertical: {} },
    };

    const cloned = cloneNode(node, 'variant');

    expect(cloned.components.layoutChild).toEqual({
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: { min: 3 }, vertical: {} },
    });
    // distinct object — mutating the clone must not touch the original
    expect(cloned.components.layoutChild).not.toBe(node.components.layoutChild);
    cloned.components.layoutChild!.bounds.horizontal.min = 99;
    expect(node.components.layoutChild!.bounds.horizontal.min).toBe(3);
  });

  it('omits layoutChild when the source has none', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(cloneNode(node, 'variant').components.layoutChild).toBeUndefined();
  });
});

describe('cloneNode — gradient transform', () => {
  it('deep-clones a gradient transform tuple (independent array, mutation does not leak)', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.fills = {
      fills: [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
            transform: [0, -1, 1, 1, 0, 0],
          },
          opacity: 1,
          visible: true,
        },
      ],
    };

    const cloned = cloneNode(node, 'variant');
    const original = node.components.fills!.fills[0]!.paint;
    const clonePaint = cloned.components.fills!.fills[0]!.paint;
    if (
      original.type !== 'linear-gradient' ||
      clonePaint.type !== 'linear-gradient'
    ) {
      throw new Error('expected linear gradients');
    }

    // Values preserved, array is a NEW instance.
    expect(clonePaint.transform).toEqual([0, -1, 1, 1, 0, 0]);
    expect(clonePaint.transform).not.toBe(original.transform);

    // Mutating the clone's transform does NOT leak into the original.
    clonePaint.transform![2] = 99;
    expect(original.transform).toEqual([0, -1, 1, 1, 0, 0]);
  });

  it('an absent transform stays absent through a clone (axis-aligned = identity)', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.fills = {
      fills: [
        {
          paint: {
            type: 'linear-gradient',
            angle: 45,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    };

    const cloned = cloneNode(node, 'variant');
    const clonePaint = cloned.components.fills!.fills[0]!.paint;
    if (clonePaint.type !== 'linear-gradient')
      throw new Error('expected linear gradient');
    expect(clonePaint.transform).toBeUndefined();
  });
});

describe('cloneNode — image adjustments / crop / tile', () => {
  it('deep-clones the image node adjustments + crop tuple (independent objects)', () => {
    const node = createNode('image', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.image = {
      src: 'data:x',
      fit: 'crop',
      adjustments: {
        exposure: 0.2,
        contrast: -0.1,
        saturation: 0.3,
        temperature: 0,
        tint: 0,
        highlights: 0.4,
        shadows: -0.5,
      },
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.25],
      tileScale: 1,
    };

    const cloned = cloneNode(node, 'variant');
    const src = node.components.image!;
    const dst = cloned.components.image!;

    // Value equality preserved.
    expect(dst.adjustments).toEqual(src.adjustments);
    expect(dst.cropTransform).toEqual(src.cropTransform);
    expect(dst.fit).toBe('crop');
    expect(dst.tileScale).toBe(1);
    // But independent references — mutating the clone can't touch the source.
    expect(dst.adjustments).not.toBe(src.adjustments);
    expect(dst.cropTransform).not.toBe(src.cropTransform);
  });

  it('a plain image (no adjustments/crop/tile) clones with the fields still absent', () => {
    const node = createNode('image', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    node.components.image = { src: 'data:x', fit: 'cover' };
    const cloned = cloneNode(node, 'variant');
    expect(cloned.components.image).toEqual({ src: 'data:x', fit: 'cover' });
    expect(cloned.components.image!.adjustments).toBeUndefined();
    expect(cloned.components.image!.cropTransform).toBeUndefined();
    expect(cloned.components.image!.tileScale).toBeUndefined();
  });
});

describe('cloneNode — behavior component', () => {
  const entries = [
    {
      id: 'e1',
      kind: 'navigate',
      title: 'Go',
      enabled: true,
      navigate: { frameId: 'f2' },
    },
    { id: 'e2', kind: 'hover', title: 'Lift', enabled: false, css: '&{}' },
  ] as const;
  it.each(['independent', 'variant'] as const)(
    'gives every copied entry a fresh id (%s)',
    (mode) => {
      const source = createNode('rect', {
        behavior: { entries: entries.map((e) => ({ ...e })) },
      });
      const copy = cloneNode(source, mode).components.behavior!.entries;
      expect(copy.map(({ id: _id, ...rest }) => rest)).toEqual(
        entries.map(({ id: _id, ...rest }) => rest),
      );
      expect(copy.map((e) => e.id)).not.toEqual(['e1', 'e2']);
      expect(new Set(copy.map((e) => e.id)).size).toBe(2);
      expect(copy[0]!.navigate).not.toBe(
        source.components.behavior!.entries[0]!.navigate,
      );
    },
  );
  it('omits behavior when the source has none', () => {
    expect(
      cloneNode(createNode('rect'), 'independent').components,
    ).not.toHaveProperty('behavior');
  });
});

describe('cloneNode — program paints and effects', () => {
  it('clonePaint deep-copies program inputs', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    node.components.fills = {
      fills: [
        {
          paint: { type: 'program', programId: 'p', inputs: { speed: [1, 2] } },
          opacity: 1,
          visible: true,
        },
      ],
    };
    const clone = cloneNode(node, 'variant');
    const src = node.components.fills!.fills[0]!.paint as unknown as {
      inputs: Record<string, number[]>;
    };
    const dst = clone.components.fills!.fills[0]!
      .paint as unknown as typeof src;
    dst.inputs.speed![0] = 99;
    expect(src.inputs.speed).toEqual([1, 2]);
  });

  it('cloneNode deep-copies program effect inputs', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    node.components.effects = {
      effects: [
        {
          type: 'program',
          programId: 'p',
          inputs: { speed: [1, 2] },
          visible: true,
        },
      ],
    };
    const clone = cloneNode(node, 'variant');
    const src = node.components.effects!.effects[0] as unknown as {
      inputs: Record<string, number[]>;
    };
    const dst = clone.components.effects!.effects[0] as unknown as typeof src;
    dst.inputs.speed![1] = 99;
    expect(src.inputs.speed).toEqual([1, 2]);
  });
});
