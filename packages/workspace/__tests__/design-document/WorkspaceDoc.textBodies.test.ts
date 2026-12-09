import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { createNode, hydrateTextFragment } from '@repo/engine/nodes';
import { readPlainText } from '@repo/engine/nodes';
import { TEXT_BODY, TEXT_DOC, NODES } from '@repo/engine/scene';
import { WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

function firstPage(doc: WorkspaceDoc) {
  return doc.getPages()[0]!;
}

async function textNode(doc: WorkspaceDoc, text: string) {
  const graph = firstPage(doc).sceneGraph;
  const node = createNode('text');
  await doc.atomic('Add text', () => {
    graph.addNode(node);
    graph.editTextBody(node.id, (body) => body.setPlainText(text));
  });
  return node.id;
}

function plain(doc: WorkspaceDoc, id: string) {
  const graph = doc
    .getPages()
    .map((page) => page.sceneGraph)
    .find((candidate) => candidate.getNode(id));
  const fragment = graph?.textBodyFragment(id);
  return fragment ? readPlainText(fragment) : undefined;
}

describe('WorkspaceDoc text body documents', () => {
  it('undoes and redoes a body edit, and peers receive every step', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'text-bodies-undo',
    });
    try {
      const id = await textNode(doc, 'first');
      await doc.atomic('Edit text', () =>
        firstPage(doc).sceneGraph.editTextBody(id, (body) =>
          body.setPlainText('second'),
        ),
      );
      expect(plain(doc, id)).toBe('second');
      await doc.undo.undoAsync();
      expect(plain(doc, id)).toBe('first');
      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'text-bodies-undo-peer' },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        expect(plain(peer, id)).toBe('first');
      } finally {
        await peer.destroy();
      }
      await doc.undo.redoAsync();
      expect(plain(doc, id)).toBe('second');
    } finally {
      await doc.destroy();
    }
  });

  it('brings a deleted text node back with its body', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'text-bodies-delete',
    });
    try {
      const id = await textNode(doc, 'keep me');
      await doc.atomic('Delete', () =>
        firstPage(doc).sceneGraph.removeNode(id),
      );
      expect(firstPage(doc).sceneGraph.getNode(id)).toBeUndefined();
      await doc.undo.undoAsync();
      expect(plain(doc, id)).toBe('keep me');
      // A text edit made before the delete can still be undone afterwards.
      await doc.undo.undoAsync();
      expect(firstPage(doc).sceneGraph.getNode(id)).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('round-trips bodies through a snapshot', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'text-bodies-snapshot',
    });
    try {
      const id = await textNode(doc, 'snapshotted');
      const clone = await WorkspaceDoc.createEphemeralFromSnapshot(
        doc.captureSnapshot(),
      );
      try {
        expect(plain(clone, id)).toBe('snapshotted');
      } finally {
        await clone.destroy();
      }
    } finally {
      await doc.destroy();
    }
  });

  it('opens a legacy nested body, converts it on the first write, and undo restores it', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'text-bodies-legacy',
    });
    try {
      const id = await textNode(doc, 'legacy');
      // Store the body the way documents written before body documents do.
      const page = firstPage(doc);
      const yNode = doc.ydoc
        .getMap<Y.Map<unknown>>('pages')
        .get(page.id)!
        .get(NODES) as Y.Map<Y.Map<unknown>>;
      const node = yNode.get(id)!;
      doc.ydoc.transact(() => {
        node.delete(TEXT_BODY);
        const fragment = new Y.XmlFragment();
        node.set(TEXT_DOC, fragment);
        hydrateTextFragment(fragment, {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'legacy' }] },
          ],
        });
      });
      const reopened = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'text-bodies-legacy-reopened' },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        const graph = reopened.getPage(page.id)!.sceneGraph;
        expect(plain(reopened, id)).toBe('legacy');
        await reopened.atomic('Edit text', () =>
          graph.editTextBody(id, (body) => body.setPlainText('converted')),
        );
        const stored = (
          reopened.ydoc
            .getMap<Y.Map<unknown>>('pages')
            .get(page.id)!
            .get(NODES) as Y.Map<Y.Map<unknown>>
        ).get(id)!;
        expect(stored.has(TEXT_DOC)).toBe(false);
        expect(stored.has(TEXT_BODY)).toBe(true);
        expect(plain(reopened, id)).toBe('converted');
        await reopened.undo.undoAsync();
        expect(plain(reopened, id)).toBe('legacy');
      } finally {
        await reopened.destroy();
      }
    } finally {
      await doc.destroy();
    }
  });

  it('copies bodies with a duplicated page', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'text-bodies-clone',
    });
    try {
      await textNode(doc, 'cloned');
      const copyId = doc.duplicatePage(firstPage(doc).id);
      const copy = doc.getPage(copyId)!;
      const copyNodeId = copy.sceneGraph.getRootIds()[0]!;
      expect(readPlainText(copy.sceneGraph.textBodyFragment(copyNodeId)!)).toBe(
        'cloned',
      );
    } finally {
      await doc.destroy();
    }
  });
});
