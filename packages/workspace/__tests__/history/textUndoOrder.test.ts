import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';

type Step = (body: Y.XmlFragment) => void;

/** The words of paragraph `index`. */
const words = (body: Y.XmlFragment, index: number) =>
  (body.get(index) as Y.XmlElement).get(0) as Y.XmlText;

/** Insert `text` after the first `after` of paragraph `index`. */
const type =
  (index: number, after: string, text: string): Step =>
  (body) => {
    const target = words(body, index);
    target.insert(target.toString().indexOf(after) + after.length, text);
  };

const erase =
  (index: number, text: string): Step =>
  (body) => {
    const target = words(body, index);
    target.delete(target.toString().indexOf(text), text.length);
  };

/** Backspace at the start of paragraph `index`: its words move up. */
const joinWithPrevious =
  (index: number): Step =>
  (body) => {
    const text = words(body, index).toString();
    body.delete(index, 1);
    const target = words(body, index - 1);
    target.insert(target.length, text);
  };

async function textLayer(workspaceId: string, paragraphs: readonly string[]) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const node = createNode('text');
  const bodyOf = (from: typeof doc) =>
    from.getPages()[0]!.sceneGraph.textBodyFragment(node.id)!;
  const read = (from: typeof doc) =>
    Array.from({ length: bodyOf(from).length }, (_, index) =>
      words(bodyOf(from), index).toString(),
    );
  await doc.atomic('Add text', () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode(node);
    graph.editTextBody(node.id, (body) =>
      body.replaceContent({
        type: 'doc',
        content: paragraphs.map((text) => ({
          type: 'paragraph',
          content: [{ type: 'text', text }],
        })),
      }),
    );
  });
  return {
    shown: () => read(doc),
    edit: (step: Step) =>
      doc.atomic('Edit text', () => {
        const body = bodyOf(doc);
        body.doc!.transact(() => step(body), doc);
      }),
    undo: () => doc.undo.undoAsync(),
    redo: () => doc.undo.redoAsync(),
    async reopened() {
      const again = await WorkspaceTesting.openFromUpdate(
        { workspaceId: `${workspaceId}-reopened` },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        return read(again);
      } finally {
        await again.destroy();
      }
    },
    destroy: () => doc.destroy(),
  };
}

describe('undo of text edits', () => {
  it('saves the words in the order the screen shows them', async () => {
    const layer = await textLayer('text-undo-order', ['Hello', 'b']);
    try {
      await layer.edit(type(1, 'b', 'ig red house'));
      await layer.edit(erase(1, ' red house'));
      await layer.undo();
      await layer.edit(type(1, 'big ', 'old '));
      await layer.edit(joinWithPrevious(1));
      expect(layer.shown()).toEqual(['Hellobig old red house']);

      await layer.undo();

      expect(layer.shown()).toEqual(['Hello', 'big old red house']);
      expect(await layer.reopened()).toEqual(['Hello', 'big old red house']);
    } finally {
      await layer.destroy();
    }
  });

  it('takes back a whole typed run after a later edit split it', async () => {
    const layer = await textLayer('text-undo-split-run', ['abc']);
    try {
      await layer.edit(type(0, 'abc', 'XY'));
      await layer.edit(erase(0, 'XY'));
      await layer.undo();
      await layer.edit(type(0, 'X', '-'));
      expect(layer.shown()).toEqual(['abcX-Y']);

      await layer.undo();
      expect(layer.shown()).toEqual(['abcXY']);
      await layer.undo();

      expect(layer.shown()).toEqual(['abc']);
      expect(await layer.reopened()).toEqual(['abc']);
      await layer.redo();
      expect(layer.shown()).toEqual(['abcXY']);
    } finally {
      await layer.destroy();
    }
  });
});
