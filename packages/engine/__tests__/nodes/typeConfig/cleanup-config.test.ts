import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createNode, getCleanupConfig, textSchema } from '@repo/engine/nodes';

describe('cleanup config', () => {
  it('rect has no cleanup.shouldRemove by default', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    expect(getCleanupConfig(node).shouldRemove).toBeUndefined();
  });
});

function writeFragment(
  fragment: Y.XmlFragment,
  content: { type: string; text?: string }[],
): void {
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
  it('text cleanup.shouldRemove returns true for empty doc', () => {
    // createNode('text') seeds an empty paragraph by default — that's the
    // exact "empty" state cleanup must catch (an unedited just-created node).
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    const shouldRemove = getCleanupConfig(node).shouldRemove;
    expect(shouldRemove).toBeDefined();
    expect(shouldRemove!(node)).toBe(true);
  });

  it('text cleanup.shouldRemove returns false for non-empty doc', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    // Overwrite the factory's empty fragment with one carrying real text.
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    writeFragment(fragment, [{ type: 'text', text: 'hi' }]);
    node.components.text!.doc = fragment;

    expect(getCleanupConfig(node).shouldRemove!(node)).toBe(false);
  });
});
