import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { createNode, createImageNode } from '../../src/nodes/factory';
import { getNodeDefaults } from '../../src/nodes/defaults';
import type { NodeType } from '../../src/nodes/types';
import { setIdGenerator } from '@repo/shared';
import { hasComponent } from '../../src/nodes/guards';
import { DEFAULT_TEXT_CREATION_DEFAULTS } from '../../src/nodes/text/textCreationDefaults';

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

describe('createNode', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  it('creates a rect with default components', () => {
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50 } });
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
    const node = createNode('frame');
    expect(hasComponent(node, 'children')).toBe(true);
    if (hasComponent(node, 'children')) {
      expect(node.components.children.clipContent).toBe(true);
    }
  });

  it('creates a text with text component', () => {
    const node = createNode('text');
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
    const node = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 24 } });
    expect(node.components.text).toBeDefined();
    expect(node.components.text!.autoResize).toBe('auto-both');
  });

  it('creates a text node with new container fields defaulted from preset', () => {
    const node = createNode('text');
    expect(node.components.text).toBeDefined();
    const t = node.components.text!;
    expect(t.textTruncation).toBe('none');
    expect(t.maxLines).toBeNull();
    expect(t.leadingTrim).toBe('none');
    expect(t.hangingPunctuation).toBe(false);
    expect(t.hangingList).toBe(false);
    expect(t.verticalAlign).toBe('top');
  });

  it('applies explicit text creation defaults without replacing non-sticky preset fields', () => {
    const node = createNode('text', undefined, {
      textCreationDefaults: {
        ...DEFAULT_TEXT_CREATION_DEFAULTS,
        horizontalAlignment: 'right',
        verticalAlignment: 'bottom',
      },
    });
    const text = node.components.text;
    if (!text) throw new Error('text component missing');
    const json = yXmlFragmentToProsemirrorJSON(text.doc);

    expect(json.content[0].attrs?.textAlign).toBe('right');
    expect(text.verticalAlign).toBe('bottom');
    expect(text.autoResize).toBe('auto-both');
    expect(text.textTruncation).toBe('none');
    expect(text.leadingTrim).toBe('none');
  });

  it('creates initial plain text with explicit creation defaults', () => {
    const node = createNode('text', undefined, {
      textContent: 'Pasted',
      textCreationDefaults: {
        ...DEFAULT_TEXT_CREATION_DEFAULTS,
        fontSize: 30,
        fontWeight: 700,
        horizontalAlignment: 'right',
      },
    });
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

  it('rejects initial text content for non-text nodes', () => {
    expect(() =>
      createNode('rect', undefined, { textContent: 'invalid' }),
    ).toThrow(/only valid for text nodes/);
  });

  it('creates a line with points and strokes', () => {
    const node = createNode('line');
    expect(hasComponent(node, 'points')).toBe(true);
    expect(hasComponent(node, 'strokes')).toBe(true);
    expect(hasComponent(node, 'fills')).toBe(false);
  });

  it('creates an arrow with arrowheads', () => {
    const node = createNode('arrow');
    expect(hasComponent(node, 'arrowheads')).toBe(true);
    if (hasComponent(node, 'arrowheads')) {
      expect(node.components.arrowheads.endArrowhead).toBe('arrow');
    }
  });

  it('applies transform overrides', () => {
    const node = createNode('rect', { transform: { x: 100, y: 200 } });
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);
    expect(node.components.transform.width).toBe(100);
  });

  it('creates a path with path, strokes, fills, and effects components', () => {
    const node = createNode('path');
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
      fills: {
        fills: [
          { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true },
        ],
      },
    });
    if (hasComponent(node, 'fills')) {
      expect(node.components.fills.fills[0]?.paint).toMatchObject({ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } });
    }
  });
});

describe('getNodeDefaults', () => {
  it('yields defaults for every NodeType without throwing', () => {
    for (const type of ALL_NODE_TYPES) {
      expect(() => getNodeDefaults(type)).not.toThrow();
    }
  });

  it('keeps the group defaults byte-identical (container discriminator, no box)', () => {
    const defaults = getNodeDefaults('group');
    expect(defaults).toEqual({
      children: { clipContent: false, layout: null },
      effects: { effects: [] },
    });
    // A group has no paint box, but owns subtree-composited effects.
    expect(defaults.fills).toBeUndefined();
    expect(defaults.strokes).toBeUndefined();
    expect(defaults.cornerRadius).toBeUndefined();
    expect(defaults.effects).toEqual({ effects: [] });
  });

  it('fires the assertNever exhaustiveness guard for an unknown type', () => {
    // A bogus type reaches the `default:` branch, which calls `assertNever`.
    // (In production a new NodeType would fail the build here instead.)
    expect(() => getNodeDefaults('bogus' as NodeType)).toThrow(/unhandled case/);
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
    const slice = createNode('slice', { transform: { x: 10, y: 20, width: 100, height: 50 } });
    expect(slice.type).toBe('slice');
    expect(slice.name).toBe('Slice');
    expect(slice.components.transform).toEqual({
      x: 10, y: 20, width: 100, height: 50, rotation: 0,
    });
    expect(slice.components.appearance).toEqual({
      opacity: 1, visible: true, locked: false, blendMode: 'normal',
    });
    expect(slice.components.fills).toBeUndefined();
    expect(slice.components.strokes).toBeUndefined();
    expect(slice.components.cornerRadius).toBeUndefined();
    expect(slice.components.children).toBeUndefined();
    expect(slice.components.effects).toBeUndefined();
  });

  it('default parentId is null', () => {
    const slice = createNode('slice');
    expect(slice.parentId).toBeNull();
  });
});
