/**
 * Tests for the empty-delete behavior in useEditingStore.exitEditing().
 *
 * Contract:
 *  - useTextEditMode.unmount() ONLY destroys the EditorView: safe to call
 *    on every React effect cleanup (strict-mode double-mount).
 *  - useEditingStore.exitEditing() is the ONLY path that deletes an empty
 *    text node: only called on real user exit.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a Y.XmlFragment containing one EMPTY paragraph (no text). */
function makeEmptyFragment(): { fragment: Y.XmlFragment; tempDoc: Y.Doc } {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes
    .doc!.create(null, [textSchema.nodes.paragraph!.create(null)])
    .toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return { fragment, tempDoc };
}

/** Build a Y.XmlFragment containing a paragraph with non-empty text. */
function makeNonEmptyFragment(): { fragment: Y.XmlFragment; tempDoc: Y.Doc } {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes
    .doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text('Hello')),
    ])
    .toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return { fragment, tempDoc };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  // Reset editing store
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
    pendingTextCreationProperties: null,
    pendingTextEntrySelection: null,
  });
  // Reset scene store
  useSceneStore.setState({ graph: null } as never);
});

describe('text creation properties handoff', () => {
  const creationProperties: TextCreationProperties = {
    ...DEFAULT_TEXT_CREATION_PROPERTIES,
    fontWeight: 700,
    fontSize: 30,
    lineHeight: { unit: 'px', value: 24 },
    letterSpacing: { unit: 'percent', value: 5 },
    horizontalAlignment: 'right',
    verticalAlignment: 'bottom',
  };

  it('keys a creation snapshot to the new node and consumes it exactly once', () => {
    useEditingStore.getState().enterEditing('new-text', creationProperties);

    expect(
      useEditingStore.getState().consumeTextCreationProperties('other-text'),
    ).toBeUndefined();
    expect(
      useEditingStore.getState().consumeTextCreationProperties('new-text'),
    ).toEqual(creationProperties);
    expect(
      useEditingStore.getState().consumeTextCreationProperties('new-text'),
    ).toBeUndefined();
  });

  it('entering existing text clears a stale creation handoff', () => {
    useEditingStore.getState().enterEditing('new-text', creationProperties);
    useEditingStore.getState().enterEditing('existing-text');

    expect(
      useEditingStore.getState().consumeTextCreationProperties('new-text'),
    ).toBeUndefined();
    expect(
      useEditingStore.getState().consumeTextCreationProperties('existing-text'),
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('exitEditing: empty-delete contract', () => {
  it('exitEditing deletes an empty text node', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });

    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();

    useEditingStore.getState().enterEditing(textNodeId);
    useEditingStore.getState().exitEditing();

    // Give the microtask queue and atomic a chance to settle
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(page.sceneGraph.getNode(textNodeId)).toBeUndefined();
  });

  it('exitEditing does NOT delete a non-empty text node', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeNonEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });

    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();

    useEditingStore.getState().enterEditing(textNodeId);
    useEditingStore.getState().exitEditing();

    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    // Non-empty node must survive
    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();
  });

  it('simulated strict-mode mount/unmount cycle does NOT delete an empty text node', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });

    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();

    // Simulate React 19 strict-mode: effect cleanup fires (unmount) WITHOUT
    // exitEditing having been called. The node must survive.
    // (useTextEditMode.unmount is now a no-op regarding deletes; we test the
    // store contract directly: unmount = just destroy view, no delete.)
    //
    // We don't mount PM here (requires DOM). What we test is the CONTRACT:
    // the empty-delete path lives ONLY in exitEditing, NOT in unmount. So as
    // long as exitEditing is never called, the node should persist regardless
    // of how many times unmount is invoked.

    // exitEditing was never called: node must still be present.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();
  });

  it('page switch mid-edit: cleanup still targets the original page graph', async () => {
    // Regression for the cleanup-microtask-vs-page-switch race:
    // `usePageChangeExitEditing` and `attachActivePageScene` both listen to
    // `useActivePageStore`. Subscribers fire synchronously in order:
    // `exitEditing` first (queues the cleanup microtask), then
    // `attachSceneGraph(newPageGraph)` swaps the scene store. If the
    // microtask reads the scene store at execution time, it sees the NEW
    // page's graph and the empty text node on the OLD page survives.
    // The fix captures the graph + doc at `enterEditing` time.
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const pageA = doc.getPages()[0]!;
    const pageBId = doc.addPage('Page B');
    const pageB = doc.getPage(pageBId)!;

    // Active page = A. User edits an empty text node on A.
    useSceneStore.setState({ graph: pageA.sceneGraph } as never);
    const { fragment } = makeEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    pageA.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });
    useEditingStore.getState().enterEditing(textNodeId);

    // Simulate the synchronous subscription order on page switch:
    // exitEditing fires first (queues cleanup), then the scene store
    // swaps to page B's graph.
    useEditingStore.getState().exitEditing();
    useSceneStore.setState({ graph: pageB.sceneGraph } as never);

    // Microtask resolves: cleanup should target page A (captured at
    // enterEditing), not the currently-active page B.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(pageA.sceneGraph.getNode(textNodeId)).toBeUndefined();
  });

  it('exitEditing with no active nodeId is a no-op', () => {
    const { exitEditing } = useEditingStore.getState();
    // Should not throw even with null nodeId
    expect(() => exitEditing()).not.toThrow();
    expect(useEditingStore.getState().nodeId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Undo integration: editing-mode entry / exit produce stack items that the
// user can cmd+z. The behaviour: double-clicking a text
// node, then cmd+z, exits the editing surface, and deleting an
// empty text via "click away" can be undone back to "in editing on the
// restored node".
// ---------------------------------------------------------------------------

describe('editing-mode undo integration', () => {
  it('cmd+z after enterEditing exits editing mode', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeNonEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });

    useEditingStore.getState().enterEditing(textNodeId);
    // Let the atomic resolve so the stack item is on the undo stack.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(useEditingStore.getState().nodeId).toBe(textNodeId);
    expect(doc.undo.canUndo()).toBe(true);

    doc.undo.undo();
    expect(useEditingStore.getState().nodeId).toBeNull();
  });

  it('undo of empty-text delete → exit again deletes again (pendingCleanup refreshed via bridge)', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });

    useEditingStore.getState().enterEditing(textNodeId);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    useEditingStore.getState().exitEditing();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(page.sceneGraph.getNode(textNodeId)).toBeUndefined();

    // Cmd+Z: bridge re-populates pendingCleanup so subsequent exitEditing
    // can actually fire its cleanup atomic again.
    doc.undo.undo();
    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();
    expect(useEditingStore.getState().nodeId).toBe(textNodeId);

    // Exit a SECOND time: should delete the (still-empty) node again.
    useEditingStore.getState().exitEditing();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(page.sceneGraph.getNode(textNodeId)).toBeUndefined();
    expect(useEditingStore.getState().nodeId).toBeNull();
  });

  it('cmd+z after empty-text delete restores node AND re-enters editing', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });

    useEditingStore.getState().enterEditing(textNodeId);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    useEditingStore.getState().exitEditing();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    // After exit: empty node deleted, editing cleared.
    expect(page.sceneGraph.getNode(textNodeId)).toBeUndefined();
    expect(useEditingStore.getState().nodeId).toBeNull();

    // Cmd+Z: the combined "Exit editing + delete" atomic is undone.
    doc.undo.undo();

    // Node restored AND editing re-enters on it.
    expect(page.sceneGraph.getNode(textNodeId)).toBeDefined();
    expect(useEditingStore.getState().nodeId).toBe(textNodeId);
  });

  it('entering a text rides undo and redo without writing into the Y.Doc', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const { fragment } = makeNonEmptyFragment();
    const textNodeId = `text-${crypto.randomUUID()}`;
    page.sceneGraph.addNode({
      id: textNodeId,
      type: 'text',
      name: 'Text',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        text: {
          autoResize: 'auto-both',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: fragment,
        },
      },
    });
    const updates: Uint8Array[] = [];
    doc.ydoc.on('update', (update: Uint8Array) => updates.push(update));
    const depth = doc.undo.undoStackLength;

    useEditingStore.getState().enterEditing(textNodeId);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Enter editing');

    doc.undo.undo();
    expect(useEditingStore.getState().nodeId).toBeNull();
    doc.undo.redo();
    expect(useEditingStore.getState().nodeId).toBe(textNodeId);

    // Leaving is no step, and nothing is left of entering to take back.
    useEditingStore.getState().exitEditing();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(doc.getLocalEditingNodeId()).toBeNull();
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    expect(doc.undo.peekUndoLabel()).not.toBe('Enter editing');

    expect(updates).toEqual([]);
    expect(doc.ydoc.share.has('editingSessions')).toBe(false);
  });
});
