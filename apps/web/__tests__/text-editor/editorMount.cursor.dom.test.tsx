/**
 * dispatchTransaction must push the PM selection into useEditingStore so the
 * rest of the editor UI (caret renderer, scrub label, etc.) reflects the
 * actual cursor position.
 *
 * Contract (Task 4):
 *  - On every transaction, `cursorPos` is updated from `state.selection.from`.
 *  - When the selection is collapsed, `selectionStart` / `selectionEnd` stay
 *    null. When it's a range, both numbers are populated.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { TextSelection } from 'prosemirror-state';
import { renderWithDoc } from '../_test-utils';
import { textSchema } from '@repo/engine/nodes';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';

function makeEmptyFragment(): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null),
  ]).toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

function makeFragmentWithText(text: string): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
  ]).toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

async function seedTextNode(
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'],
  initialText = '',
) {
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
        doc: initialText === '' ? makeEmptyFragment() : makeFragmentWithText(initialText),
      },
    },
  });
  return nodeId;
}

beforeEach(() => {
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
  useSceneStore.setState({ graph: null } as never);
  // jsdom does not implement document.elementFromPoint, which PM's mousedown
  // handler calls via posAtCoords. Stub it so PM bails out gracefully when
  // userEvent.type fires synthetic pointer events at the editable.
  if (!('elementFromPoint' in document)) {
    (document as Document & { elementFromPoint: () => null }).elementFromPoint = () => null;
  }
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

async function findProseMirror(): Promise<HTMLElement> {
  // PM renders the editable as <div class="ProseMirror" contenteditable="true">.
  // Poll until it appears (mount goes through two RAFs before focus).
  for (let i = 0; i < 50; i++) {
    const el = document.querySelector<HTMLElement>('.ProseMirror[contenteditable="true"]');
    if (el) return el;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('ProseMirror editable did not mount');
}

describe('EditorMount — initial selection', () => {
  // Standard text-tool entry: double-click to edit selects the whole content so the next
  // keystroke replaces it. Asserting the selection is non-collapsed and
  // spans the entire document covers both the "replace on type" and "Cmd+A
  // not needed" UX expectations.
  it('select-all on mount when text exists → selection covers the whole doc', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const { from, to } = view.state.selection;
    expect(from).toBe(0);
    expect(to).toBe(view.state.doc.content.size);
    expect(view.state.selection.empty).toBe(false);
  });

  it('empty doc on mount → collapsed selection (no AllSelection over nothing)', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    expect(view.state.selection.empty).toBe(true);
  });
});

describe('EditorMount — whitespace mode matches canvas wrap behavior', () => {
  // Auto-width / auto-both preset: canvas keeps everything on a single line
  // (wrapWidth = Infinity in `layout.ts`). PM editable must agree, or the
  // contenteditable wraps at the host's CSS width when the measured text
  // overflows by a subpixel — landing `coordsAtPos` on a second PM-only line
  // and rendering the caret at the start of the line instead of end-of-text.
  it('auto-both preset → editable whiteSpace is "pre" (no soft wrap)', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    expect(getComputedStyle(editable).whiteSpace).toBe('pre');
  });
});

describe('EditorMount — cursor + selection propagation', () => {
  it('typing updates useEditingStore.cursorPos', async () => {
    const { doc, user } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    // Skip user.click — jsdom doesn't implement elementFromPoint, which PM's
    // mousedown handler invokes via posAtCoords. Focus directly and type.
    // Post-T4.2: the selection-decoration plugin's `pointerdown` handler
    // intercepts userEvent's internal click and dispatches an engine-derived
    // selection. With zero-rect host bounds in jsdom this lands at pos 0,
    // breaking the typing flow — pass `skipClick: true` so userEvent's
    // keyboard step runs against the already-focused editable.
    editable.focus();
    await user.type(editable, 'abc', { skipClick: true });

    // PM positions count the paragraph open token at 0; typing 3 chars
    // places the caret at position 4 (1 + 3).
    expect(useEditingStore.getState().cursorPos).toBeGreaterThan(1);
    expect(useEditingStore.getState().selectionStart).toBeNull();
    expect(useEditingStore.getState().selectionEnd).toBeNull();
  });

  it('expanding the selection populates selectionStart/End with a range', async () => {
    const { doc, user } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();
    await user.type(editable, 'abcd', { skipClick: true });

    // jsdom doesn't translate keyboard arrow events into PM selection moves
    // (no native selectionchange). Dispatch a TextSelection transaction
    // directly through the live view — that's exactly the code path PM uses
    // when the browser drives selection via shift+arrow in a real browser.
    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, docSize - 2, docSize),
      ),
    );

    const { selectionStart, selectionEnd } = useEditingStore.getState();
    expect(selectionStart).not.toBeNull();
    expect(selectionEnd).not.toBeNull();
    expect(Math.abs(selectionEnd! - selectionStart!)).toBe(2);
  });
});
