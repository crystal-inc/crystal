import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createNode, getCleanupConfig, getCreationConfigByType } from '@repo/engine/nodes';
import { textSchema } from '@repo/engine/nodes/text/schema';

describe('cleanup config', () => {
  it('rect has no cleanup.validate by default', () => {
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    expect(getCleanupConfig(node).validate).toBeUndefined();
  });
});

describe('creation.clickCreateSize', () => {
  it('rect defaults to 100x100', () => {
    expect(getCreationConfigByType('rect').clickCreateSize).toEqual({ width: 100, height: 100 });
  });

  it('frame defaults to 100x100', () => {
    expect(getCreationConfigByType('frame').clickCreateSize).toEqual({ width: 100, height: 100 });
  });
});

function writeFragment(fragment: Y.XmlFragment, content: { type: string; text?: string }[]): void {
  const docNode = textSchema.nodeFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
        content,
      },
    ],
  });
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
}

describe('text typeConfig overrides', () => {
  it('text clickCreateSize is 0x24', () => {
    expect(getCreationConfigByType('text').clickCreateSize).toEqual({ width: 0, height: 24 });
  });

  it('text cleanup.validate returns true for empty doc', () => {
    // createNode('text') seeds an empty paragraph by default — that's the
    // exact "empty" state cleanup must catch (an unedited just-created node).
    const node = createNode('text', { transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 } });
    const validate = getCleanupConfig(node).validate;
    expect(validate).toBeDefined();
    expect(validate!(node)).toBe(true);
  });

  it('text cleanup.validate returns false for non-empty doc', () => {
    const node = createNode('text', { transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 } });
    // Overwrite the factory's empty fragment with one carrying real text.
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    writeFragment(fragment, [{ type: 'text', text: 'hi' }]);
    node.components.text!.doc = fragment;

    expect(getCleanupConfig(node).validate!(node)).toBe(false);
  });
});
