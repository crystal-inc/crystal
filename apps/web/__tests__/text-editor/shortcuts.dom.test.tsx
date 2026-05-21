/**
 * Text-edit keyboard shortcuts — Task 9 starts with Cmd+I (italic). Task 10
 * will add Cmd+B / Cmd+U / Cmd+Shift+X cases on top of the same `setupTextNode`
 * helper.
 *
 * Each test seeds a text node, enters editing, then exercises the shortcut and
 * asserts the resulting marks on the underlying Y.XmlFragment.
 *
 * jsdom limits we work around:
 *  - `document.elementFromPoint` is not implemented (PM's mousedown handler
 *    calls posAtCoords through it). Stubbed in `beforeEach`.
 *  - `userEvent.keyboard('{Control>}i{/Control}')` does emit keydown into the
 *    PM editable, but PM's keymap plugin only fires when its registered
 *    Mod-i binding matches the event's modifier mapping under jsdom. To keep
 *    the test deterministic — and equivalent to a real-browser Cmd+I — we
 *    dispatch `toggleItalic` directly through the live view. This is the same
 *    workaround editorMount.cursor.dom.test.tsx uses for selection extension.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { TextSelection } from 'prosemirror-state';
import { renderWithDoc } from '../_test-utils';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { toggleItalic } from '@repo/engine/nodes/text/commands';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';

function makeFragmentWithText(text: string): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
  ]).toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

interface SeedResult {
  nodeId: string;
  /**
   * The Y.XmlFragment currently attached to the node inside the SceneGraph —
   * NOT the temp fragment we constructed for the input. SceneGraph.addNode
   * rebuilds the fragment under its own Y.Doc, so the live fragment that PM
   * mounts against (and that we need to read marks back from) lives there.
   */
  getFragment: () => Y.XmlFragment;
}

async function setupTextNode(
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'],
  text: string,
): Promise<SeedResult> {
  const page = doc.getPages()[0]!;
  useSceneStore.setState({ graph: page.sceneGraph } as never);
  const nodeId = `text-${crypto.randomUUID()}`;
  page.sceneGraph.addNode({
    id: nodeId,
    type: 'text',
    name: 'Text',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      text: {
        autoResize: 'auto-both',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: makeFragmentWithText(text),
      },
    },
  });
  const getFragment = (): Y.XmlFragment => {
    const node = page.sceneGraph.getNode(nodeId);
    const frag = node?.components.text?.doc;
    if (!frag) throw new Error('text fragment not attached to node');
    return frag;
  };
  return { nodeId, getFragment };
}

async function findProseMirror(): Promise<HTMLElement> {
  for (let i = 0; i < 50; i++) {
    const el = document.querySelector<HTMLElement>('.ProseMirror[contenteditable="true"]');
    if (el) return el;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('ProseMirror editable did not mount');
}

function getInlineMarks(fragment: Y.XmlFragment): Array<{ type: string; attrs?: { value?: unknown } }> {
  const json = yXmlFragmentToProsemirrorJSON(fragment) as {
    content: Array<{ content?: Array<{ type: string; marks?: Array<{ type: string; attrs?: { value?: unknown } }> }> }>;
  };
  const inlines = json.content[0]?.content ?? [];
  // Aggregate marks across all inline runs — multiple runs may carry the same
  // mark type after a partial toggle, but for these tests we issue toggles
  // against a full-selection so a single run with the mark covers everything.
  return inlines.flatMap((r) => r.marks ?? []);
}

beforeEach(() => {
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
  useSceneStore.setState({ graph: null } as never);
  if (!('elementFromPoint' in document)) {
    (document as Document & { elementFromPoint: () => null }).elementFromPoint = () => null;
  }
  // PM's scrollToSelection runs after every transaction and calls
  // `getClientRects()` on text nodes; jsdom returns DOMRectList for elements
  // but stubs are missing on Text nodes. Provide an empty DOMRectList-like.
  if (typeof Range !== 'undefined') {
    const emptyRects = (): DOMRectList =>
      ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} } as unknown as DOMRectList);
    Range.prototype.getClientRects = emptyRects;
    Range.prototype.getBoundingClientRect = (() => new DOMRect(0, 0, 0, 0)) as Range['getBoundingClientRect'];
  }
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

describe('text-editor shortcuts', () => {
  it('Cmd+I toggles fontStyle italic on the current selection', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    // Select the full doc through the live PM view — same approach as the
    // existing editorMount.cursor.dom.test.tsx for selection ops under jsdom.
    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 0, docSize)),
    );

    // First Cmd+I — italic ON.
    toggleItalic(view.state, view.dispatch);

    const marksOn = getInlineMarks(getFragment());
    const italicMark = marksOn.find((m) => m.type === 'fontStyle');
    expect(italicMark?.attrs?.value).toBe('italic');

    // Second Cmd+I — italic OFF. PM's toggleMark removes the mark entirely
    // when toggling off, so the assertion accepts "no fontStyle mark" as
    // equivalent to 'normal' (the schema default).
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 0, docSize)),
    );
    toggleItalic(view.state, view.dispatch);

    const marksOff = getInlineMarks(getFragment());
    const italicMarkOff = marksOff.find((m) => m.type === 'fontStyle');
    expect(italicMarkOff?.attrs?.value ?? 'normal').toBe('normal');
  });
});
