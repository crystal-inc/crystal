import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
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
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment, ySyncPluginKey } from 'y-prosemirror';
import { AllSelection, EditorState, TextSelection } from 'prosemirror-state';
import { renderWithDoc } from '../_test-utils';
import { registerLiveTestScene } from '../_sceneTargetTestUtils';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import {
  shouldCaptureTextCreationPropertiesForTransaction,
  shouldClaimTextEditingOwnershipForTransaction,
} from '@/features/text-editor/EditorMount';
import { applyListKindAtScope } from '@/features/editor/core/text/applyTextEdit';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { TEXT_POINTER_SELECTION_CAPTURE_META } from '@/features/text-editor/selectionDecoration';

function makeEmptyFragment(): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes
    .doc!.create(null, [textSchema.nodes.paragraph!.create(null)])
    .toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

function makeFragmentWithText(text: string): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const pmJson = textSchema.nodes
    .doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
    ])
    .toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

/**
 * Multi-paragraph fragment. Used by arrow-navigation tests where the cursor
 * must move between visual lines — `\n` in PM is a paragraph boundary, so
 * each entry becomes its own paragraph node.
 */
function makeMultiParagraphFragment(paragraphs: string[]): Y.XmlFragment {
  const tempDoc = new Y.Doc();
  const fragment = tempDoc.get('src', Y.XmlFragment);
  const nodes = paragraphs.map((text) =>
    textSchema.nodes.paragraph!.create(
      null,
      text.length === 0 ? [] : [textSchema.text(text)],
    ),
  );
  const pmJson = textSchema.nodes.doc!.create(null, nodes).toJSON();
  prosemirrorJSONToYXmlFragment(textSchema, pmJson, fragment);
  return fragment;
}

async function seedMultiParagraphTextNode(
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'],
  paragraphs: string[],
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
      transform: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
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
        doc: makeMultiParagraphFragment(paragraphs),
      },
    },
  });
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  return nodeId;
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
        doc:
          initialText === ''
            ? makeEmptyFragment()
            : makeFragmentWithText(initialText),
      },
    },
  });
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  return nodeId;
}

beforeEach(() => {
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
    lastEntrySource: null,
    pendingTextCreationProperties: null,
    pendingTextEntrySelection: null,
  });
  useSceneStore.setState({ graph: null } as never);
  setActiveTextLayoutSource({
    getLayoutSnapshot: (nodeId) => {
      const node = useSceneStore.getState().graph?.getNode(nodeId);
      if (!node?.components.text) return null;
      const text = node.components.text;
      const transform = node.components.transform;
      return layoutTextDoc(text.doc, {
        boxWidth: transform.width,
        boxHeight: transform.height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });
    },
  });
  // jsdom does not implement document.elementFromPoint, which PM's mousedown
  // handler calls via posAtCoords. Stub it so PM bails out gracefully when
  // userEvent.type fires synthetic pointer events at the editable.
  if (!('elementFromPoint' in document)) {
    (document as Document & { elementFromPoint: () => null }).elementFromPoint =
      () => null;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSceneStore.setState({ graph: null } as never);
  setCurrentLocalScene(null);
  setActiveTextLayoutSource(null);
});

async function findProseMirror(): Promise<HTMLElement> {
  // PM renders the editable as <div class="ProseMirror" contenteditable="true">.
  // Poll until it appears (mount goes through two RAFs before focus).
  for (let i = 0; i < 50; i++) {
    const el = document.querySelector<HTMLElement>(
      '.ProseMirror[contenteditable="true"]',
    );
    if (el) return el;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('ProseMirror editable did not mount');
}

describe('EditorMount — initial selection', () => {
  it('mounts the canonical unit-aware baseline metrics', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    expect(editable.style.fontFamily).toContain('Inter');
    expect(editable.style.fontSize).toBe('16px');
    expect(editable.style.fontWeight).toBe('400');
    expect(editable.style.lineHeight).toBe('1.2');
    expect(editable.style.letterSpacing).toBe('0em');
  });

  it('anchors the metric-faithful editor overlay to the viewport', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    expect(editable.parentElement?.style.position).toBe('fixed');
  });

  it('mounts a newly created text editor from its one-shot creation snapshot', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    const creationProperties: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontFamily: 'Roboto',
      fontWeight: 700,
      fontSize: 30,
      lineHeight: { unit: 'px', value: 24 },
      letterSpacing: { unit: 'percent', value: 5 },
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    };

    useEditingStore.getState().enterEditing(nodeId, creationProperties);
    const editable = await findProseMirror();
    const view = useTextEditMode.getState().mountedEditor!.view;
    const storedMarks = new Map(
      (view.state.storedMarks ?? []).map((mark) => [
        mark.type.name,
        mark.attrs.value,
      ]),
    );

    expect(editable.style.fontFamily).toContain('Roboto');
    expect(editable.style.fontSize).toBe('30px');
    expect(editable.style.fontWeight).toBe('700');
    expect(editable.style.lineHeight).toBe('24px');
    expect(editable.style.letterSpacing).toBe('0.05em');
    expect(storedMarks.get('fontFamily')).toBe('Roboto');
    expect(storedMarks.get('fontWeight')).toBe(700);
    expect(storedMarks.get('fontSize')).toBe(30);
    expect(storedMarks.get('lineHeight')).toEqual({
      unit: 'px',
      value: 24,
    });
    expect(storedMarks.get('letterSpacing')).toEqual({
      unit: 'percent',
      value: 5,
    });
    expect(useEditingStore.getState().pendingTextCreationProperties).toBeNull();
  });

  // Ordinary user entry, such as a move-tool double-click, selects the whole content so
  // the next keystroke replaces it. Asserting the selection is non-collapsed and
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

  it('Text-tool entry at a screen point mounts a collapsed caret at that point', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 50,
      right: 200,
      bottom: 50,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    useEditingStore
      .getState()
      .enterEditing(nodeId, undefined, { kind: 'screen-point', x: 190, y: 5 });
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.from).toBe(6);
  });

  it('preserves the Text-tool screen-point caret across StrictMode effect replay', async () => {
    // The canvas/document lifetime surrounds StrictMode's editor replay;
    // replay must not tear down the owner before the Text tool enters editing.
    const doc = await WorkspaceTesting.open({
      workspaceId: `strict-text-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const nodeId = await seedTextNode(doc, 'hello');
    const scene = registerLiveTestScene(doc);
    const editors: NonNullable<
      ReturnType<typeof useTextEditMode.getState>['mountedEditor']
    >[] = [];
    const unsubscribe = useTextEditMode.subscribe((state, previous) => {
      if (state.mountedEditor && state.mountedEditor !== previous.mountedEditor)
        editors.push(state.mountedEditor);
    });
    const view = render(
      <WorkspaceDocProvider value={doc}>
        <TextEditorOverlay />
      </WorkspaceDocProvider>,
      { reactStrictMode: true },
    );
    try {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 200,
        height: 50,
        right: 200,
        bottom: 50,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      useEditingStore.getState().enterEditing(nodeId, undefined, {
        kind: 'screen-point',
        x: 190,
        y: 5,
      });
      await findProseMirror();
      const active = useTextEditMode.getState().mountedEditor!.view;
      expect(editors).toHaveLength(2);
      expect(editors[0]!.view.isDestroyed).toBe(true);
      expect(editors[1]!.view).toBe(active);
      expect(active.state.selection.empty).toBe(true);
      expect(active.state.selection.from).toBe(6);
    } finally {
      view.unmount();
      unsubscribe();
      scene.release();
      await doc.destroy();
    }
  });

  it('empty doc on mount → collapsed selection (no AllSelection over nothing)', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc);
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    expect(view.state.selection.empty).toBe(true);
  });

  // Bug repro (browser): type "hello", Escape, Cmd+Z #1 re-enters editing.
  // Without the fix, mountTextEditor unconditionally dispatched AllSelection
  // over "hello", stomping the caret that yUndoBridge would otherwise
  // restore from its stamped RelativePosition meta. On the next Cmd+Z the
  // active AllSelection mapped through the text-revert to `AllSelection(0, 2)`
  // over the empty paragraph, which `buildSelectionRects` renders as an
  // empty-paragraph marker instead of a caret.
  //
  // The fix routes Yjs-driven re-mounts (undo restoring editing via the
  // `_setNodeIdFromYjs` bridge) through `entrySource: 'yjs'`,
  // leaving PM's default selection in place so yUndoBridge can run.
  it('yjs-driven entry on non-empty doc → selection NOT clobbered to AllSelection', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');

    // Simulate the undo/redo / remote-peer path: `_setNodeIdFromYjs` is what
    // the `yEditingSessions` → Zustand bridge calls when Yjs restores an
    // editing session (e.g. Cmd+Z reverting "Exit editing").
    useEditingStore.getState()._setNodeIdFromYjs(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    // PM's default for a freshly-constructed state lands at the start of the
    // doc as a collapsed selection. The point of this test is that mount did
    // NOT replace it with AllSelection(0, content.size).
    const { from, to } = view.state.selection;
    expect(view.state.selection.empty).toBe(true);
    expect(from).toBe(to);
    expect(to).toBeLessThan(view.state.doc.content.size);
  });

  it('deferred editor focus does not steal focus claimed after mount', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    const externalInput = document.createElement('input');
    document.body.appendChild(externalInput);

    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();
    externalInput.focus();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    expect(document.activeElement).toBe(externalInput);
    externalInput.remove();
  });
});

/**
 * The PM contenteditable is the only DOM element that receives focus during
 * text editing — the visible glyphs come from render-core. Without ARIA roles a
 * screen reader sees a generic contenteditable, not a text input; without
 * `spellcheck=false` the browser may paint red squigglies that leak through
 * the transparent editable on top of the canvas-rendered text. Both are
 * cheap one-line attribute writes after `EditorView` is constructed.
 */
describe('EditorMount — accessibility + spellcheck', () => {
  it('PM editable carries ARIA textbox role + aria-multiline + aria-label', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    expect(editable.getAttribute('role')).toBe('textbox');
    expect(editable.getAttribute('aria-multiline')).toBe('true');
    expect(editable.getAttribute('aria-label')).toBeTruthy();
    expect(editable.hasAttribute('data-canvas-text-editor')).toBe(true);
  });

  it('PM editable has spellcheck disabled to suppress browser squigglies', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'misspell');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    // Read the reflected attribute — jsdom doesn't always expose the
    // `spellcheck` IDL property, but the attribute is what the browser
    // consults to suppress the spellcheck overlay anyway.
    expect(editable.getAttribute('spellcheck')).toBe('false');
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
  it('captures local transitions except transient phases of one pointer gesture', () => {
    const state = EditorState.create({
      schema: textSchema,
      doc: textSchema.nodes.doc!.create(null, [
        textSchema.nodes.paragraph!.create(null, textSchema.text('hello')),
      ]),
    });

    const selectionOnly = state.tr.setSelection(
      TextSelection.create(state.doc, 1, 3),
    );
    const transientPointerSelection = state.tr
      .setSelection(TextSelection.create(state.doc, 1, 3))
      .setMeta(TEXT_POINTER_SELECTION_CAPTURE_META, 'transient');
    const typing = state.tr.insertText('X');
    const typingStyle = state.tr.setStoredMarks([
      textSchema.marks.fontSize.create({
        value: 30,
        tokenRef: null,
      }),
    ]);
    const passiveYjsTyping = state.tr
      .insertText('Y')
      .setMeta(ySyncPluginKey, { isChangeOrigin: true });

    expect(
      shouldCaptureTextCreationPropertiesForTransaction(selectionOnly),
    ).toBe(true);
    expect(
      shouldCaptureTextCreationPropertiesForTransaction(
        transientPointerSelection,
      ),
    ).toBe(false);
    expect(shouldCaptureTextCreationPropertiesForTransaction(typing)).toBe(
      true,
    );
    expect(shouldCaptureTextCreationPropertiesForTransaction(typingStyle)).toBe(
      true,
    );
    expect(shouldClaimTextEditingOwnershipForTransaction(selectionOnly)).toBe(
      false,
    );
    expect(shouldClaimTextEditingOwnershipForTransaction(typing)).toBe(true);
    expect(shouldClaimTextEditingOwnershipForTransaction(typingStyle)).toBe(
      true,
    );
    expect(
      shouldClaimTextEditingOwnershipForTransaction(passiveYjsTyping),
    ).toBe(false);
  });

  it('replacing a uniformly styled selection inherits that selection style', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const fontSize = textSchema.marks.fontSize.create({
      value: 30,
      tokenRef: null,
    });
    view.dispatch(
      view.state.tr.addMark(
        view.state.selection.from,
        view.state.selection.to,
        fontSize,
      ),
    );
    view.dispatch(view.state.tr.insertText('X'));

    expect(view.state.doc.textContent).toBe('X');
    expect(
      view.state.doc.firstChild?.firstChild?.marks.find(
        (mark) => mark.type.name === 'fontSize',
      )?.attrs.value,
    ).toBe(30);
  });

  it('deleting a uniformly styled full selection keeps its typing style', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const fontSize = textSchema.marks.fontSize.create({
      value: 30,
      tokenRef: null,
    });
    view.dispatch(
      view.state.tr.addMark(
        view.state.selection.from,
        view.state.selection.to,
        fontSize,
      ),
    );
    view.dispatch(view.state.tr.deleteSelection());

    expect(view.state.doc.textContent).toBe('');
    expect(
      view.state.storedMarks?.find((mark) => mark.type.name === 'fontSize')
        ?.attrs.value,
    ).toBe(30);
  });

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

  it('a local delete claims a Yjs-restored session before tool exit cleanup', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    const page = doc.getPages()[0]!;
    doc.setLocalEditingNodeIdSilently(nodeId);
    useEditingStore.getState()._setNodeIdFromYjs(nodeId);
    useToolStore.setState({ activeTool: 'text', pendingDrop: null });
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr
        .setSelection(new AllSelection(view.state.doc))
        .deleteSelection(),
    );

    expect(view.state.doc.textContent).toBe('');
    expect(useEditingStore.getState().lastEntrySource).toBe('user');

    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');
    const exitEditingSilently = vi.spyOn(
      useEditingStore.getState(),
      'exitEditingSilently',
    );

    useToolStore.getState().setTool('frame');

    expect(exitEditing).toHaveBeenCalledTimes(1);
    expect(exitEditingSilently).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(doc.getLocalEditingNodeId()).toBeNull();
      expect(page.sceneGraph.getNode(nodeId)).toBeUndefined();
    });
  });

  it('keeps a Yjs-restored session passive through editor bootstrap', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    doc.setLocalEditingNodeIdSilently(nodeId);
    useEditingStore.getState()._setNodeIdFromYjs(nodeId);
    useToolStore.setState({ activeTool: 'text', pendingDrop: null });
    await findProseMirror();

    expect(useEditingStore.getState().lastEntrySource).toBe('yjs');

    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');
    const exitEditingSilently = vi.spyOn(
      useEditingStore.getState(),
      'exitEditingSilently',
    );

    useToolStore.getState().setTool('frame');

    expect(exitEditing).not.toHaveBeenCalled();
    expect(exitEditingSilently).toHaveBeenCalledTimes(1);
    expect(doc.getLocalEditingNodeId()).toBeNull();
  });

  it('a local stored-mark change claims a Yjs-restored session before tool exit', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    doc.setLocalEditingNodeIdSilently(nodeId);
    useEditingStore.getState()._setNodeIdFromYjs(nodeId);
    useToolStore.setState({ activeTool: 'text', pendingDrop: null });
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr.setStoredMarks([
        textSchema.marks.fontSize.create({
          value: 30,
          tokenRef: null,
        }),
      ]),
    );

    expect(useEditingStore.getState().lastEntrySource).toBe('user');

    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');
    const exitEditingSilently = vi.spyOn(
      useEditingStore.getState(),
      'exitEditingSilently',
    );

    useToolStore.getState().setTool('frame');

    expect(exitEditing).toHaveBeenCalledTimes(1);
    expect(exitEditingSilently).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(doc.getLocalEditingNodeId()).toBeNull();
    });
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

  it('keeps a selected paragraph editable while switching list kinds', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'Hello');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));

    const apply = async (kind: 'none' | 'bullet' | 'ordered') => {
      const editing = useEditingStore.getState();
      const result = await applyListKindAtScope(
        editing.selectionStart !== null && editing.selectionEnd !== null
          ? {
              kind: 'range',
              nodeId,
              from: editing.selectionStart,
              to: editing.selectionEnd,
            }
          : { kind: 'cursor', nodeId, pos: editing.cursorPos },
        [nodeId],
        kind,
      );
      expect(result.ok).toBe(true);

      const expectedNode =
        kind === 'none'
          ? 'paragraph'
          : kind === 'bullet'
            ? 'bullet_list'
            : 'ordered_list';
      await waitFor(() => {
        expect(view.state.doc.firstChild?.type.name).toBe(expectedNode);
      });
      expect(useEditingStore.getState().nodeId).toBe(nodeId);
      expect(view.isDestroyed).toBe(false);
    };

    await apply('bullet');
    await apply('ordered');
    await apply('none');
  });
});

/**
 * Vertical arrow navigation must follow the engine's text layout, not the
 * browser's DOM line geometry. PM's default ArrowDown uses
 * `Range.getClientRects` against the contenteditable's painted lines — those
 * lines can drift from the render-core lines on proportional fonts,
 * percent line-height, or any font-fallback divergence. The keymap built in
 * `buildNavigationKeymap` maps the current PM head to the engine layout,
 * walks one line in the requested direction, and snaps back to the closest
 * grapheme on that line. Same geometry the caret paints from — they cannot
 * desync.
 */
describe('EditorMount — engine-driven arrow navigation', () => {
  function dispatchKey(
    target: HTMLElement,
    key: string,
    opts: { shiftKey?: boolean } = {},
  ) {
    const event = new KeyboardEvent('keydown', {
      key,
      shiftKey: opts.shiftKey ?? false,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
  }

  it('defers Home to ProseMirror when canonical geometry is missing', async () => {
    setActiveTextLayoutSource(null);
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 7)),
    );

    dispatchKey(editable, 'Home');

    expect(view.state.selection.from).toBe(7);
  });

  it('ArrowLeft synchronously collapses a full selection at the first text position', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr
        .setSelection(new AllSelection(view.state.doc))
        .setStoredMarks([
          textSchema.marks.fontSize.create({
            value: 16,
            tokenRef: null,
          }),
        ]),
    );

    dispatchKey(editable, 'ArrowLeft');

    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.from).toBe(1);
    expect(view.state.storedMarks).toBeNull();
  });

  it('ArrowDown moves to next visible line at same inline position', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedMultiParagraphTextNode(doc, ['first', 'second']);
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    // Pos 3 sits inside "first" (1 = paragraph-open token, 2 = after 'f',
    // 3 = after 'fi'). First paragraph's end is at pos 6 → "second" starts
    // at pos 8 (skip closing token + opening token of next paragraph).
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 3)),
    );

    dispatchKey(editable, 'ArrowDown');

    const { from, to } = view.state.selection;
    expect(from).toBe(to); // collapsed
    expect(from).toBeGreaterThan(6); // past the first paragraph
  });

  it('ArrowUp/Down and Home/End follow visual lines inside one wrapped paragraph', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'AV To fi AV To fi AV To fi');
    const node = useSceneStore.getState().graph!.getNode(nodeId)!;
    node.components.transform.width = 70;
    node.components.transform.height = 200;
    node.components.text!.autoResize = 'fixed';
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    const view = useTextEditMode.getState().mountedEditor!.view;

    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)),
    );
    dispatchKey(editable, 'ArrowDown');
    const secondLinePos = view.state.selection.head;
    expect(secondLinePos).toBeGreaterThan(2);

    dispatchKey(editable, 'Home');
    const secondLineStart = view.state.selection.head;
    expect(secondLineStart).toBeGreaterThan(1);
    dispatchKey(editable, 'End');
    expect(view.state.selection.head).toBeGreaterThan(secondLineStart);

    dispatchKey(editable, 'ArrowUp');
    expect(view.state.selection.head).toBeLessThan(secondLineStart);
  });

  it('ArrowUp from second line lands on first line', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedMultiParagraphTextNode(doc, ['first', 'second']);
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    // Pos 10 sits inside "second" (paragraph-open at 7, +3 chars → 10).
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 10)),
    );

    dispatchKey(editable, 'ArrowUp');

    const { from, to } = view.state.selection;
    expect(from).toBe(to); // collapsed
    expect(from).toBeLessThan(7); // back on the first paragraph
    expect(from).toBeGreaterThan(0); // not at doc start
  });

  it('Home moves to start of current line', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    // Place caret near end of "hello world" (text starts at pos 1).
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 10)),
    );

    dispatchKey(editable, 'Home');

    const { from, to } = view.state.selection;
    expect(from).toBe(to); // collapsed
    expect(from).toBe(1); // line start = paragraph-content start
  });

  it('End moves to end of current line', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    // Place caret at start.
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)),
    );

    dispatchKey(editable, 'End');

    const { from, to } = view.state.selection;
    expect(from).toBe(to); // collapsed
    // "hello world" is 11 chars; line end is pos 12 (1 + 11).
    expect(from).toBe(12);
  });

  it('Shift+ArrowDown extends selection from anchor', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedMultiParagraphTextNode(doc, ['first', 'second']);
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 3)),
    );

    dispatchKey(editable, 'ArrowDown', { shiftKey: true });

    const { anchor, head } = view.state.selection;
    expect(anchor).toBe(3); // anchor stays at original position
    expect(head).toBeGreaterThan(6); // head moves to the second paragraph
  });

  it('Shift+Home extends selection to line start', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'hello world');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 7)),
    );

    dispatchKey(editable, 'Home', { shiftKey: true });

    const { anchor, head } = view.state.selection;
    expect(anchor).toBe(7); // anchor preserved
    expect(head).toBe(1); // head at line start
  });
});

it('refuses a retained ProseMirror local text transaction immediately when authority changes to View', async () => {
  const { doc } = await renderWithDoc(<TextEditorOverlay />);
  const nodeId = await seedTextNode(doc, 'Original');
  const authority = createWorkspaceEditAuthority({
    capabilities: { canView: true, canEdit: true },
    authorizationVersion: 'edit',
  });
  bindWorkspaceEditAuthority(doc, authority);
  useEditingStore.getState().enterEditing(nodeId);
  await findProseMirror();
  const view = useTextEditMode.getState().mountedEditor!.view;
  const before = doc.getRevision();
  await act(async () => {
    authority.update({
      capabilities: { canView: true, canEdit: false },
      authorizationVersion: 'view',
    });
    expect(view.editable).toBe(false);
    view.dispatch(view.state.tr.insertText('Denied', 1));
    expect(view.state.doc.textContent).toBe('Original');
  });
  expect(doc.getRevision()).toBe(before);
  expect(document.querySelector('.ProseMirror')).toBeNull();
});

it.each([30, 14])(
  'preserves the current empty-editor typography after authority remount: %i',
  async (size) => {
    await withPausedTextEditor(
      '',
      async ({ nodeId, view, pause, resume }) => {
        if (size !== 30)
          act(() =>
            view.dispatch(
              view.state.tr.setStoredMarks([
                ...(view.state.storedMarks ?? []).filter(
                  (mark) => mark.type.name !== 'fontSize',
                ),
                textSchema.marks.fontSize!.create({ value: size }),
              ]),
            ),
          );
        expect(creationPropertyMemory.get('text')).toMatchObject({
          fontWeight: 700,
          fontSize: size,
        });
        await pause();
        expect(useEditingStore.getState().nodeId).toBe(nodeId);
        const next = await resume();
        expect(next).not.toBe(view);
        expect(
          next.state.storedMarks?.find((mark) => mark.type.name === 'fontSize')
            ?.attrs.value,
        ).toBe(size);
        expect(
          next.state.storedMarks?.find(
            (mark) => mark.type.name === 'fontWeight',
          )?.attrs.value,
        ).toBe(700);
        expect(next.dom.style.fontSize).toBe(`${size}px`);
        expect(next.dom.style.fontWeight).toBe('700');
        expect(creationPropertyMemory.get('text')).toMatchObject({
          fontWeight: 700,
          fontSize: size,
        });
      },
      {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontWeight: 700,
        fontSize: 30,
        lineHeight: { unit: 'px', value: 24 },
        letterSpacing: { unit: 'percent', value: 5 },
      },
    );
  },
);

/**
 * A second participant on a copy of `doc`. A text body lives in a body
 * document carried by the workspace document, so a peer edits it through its
 * own graph and its update reaches `doc` as a received workspace update.
 */
async function openPeerWorkspace(doc: WorkspaceDoc) {
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    doc.captureSnapshot(),
  );
  const since = Y.encodeStateVector(peer.ydoc);
  return {
    textBody: (nodeId: string) =>
      peer.getPages()[0]!.sceneGraph.textBodyFragment(nodeId) ?? null,
    update: () => Y.encodeStateAsUpdate(peer.ydoc, since),
    destroy: () => peer.destroy(),
  };
}

async function withPausedTextEditor(
  initialText: string,
  run: (fixture: {
    doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'];
    nodeId: string;
    view: NonNullable<ReturnType<typeof getActiveTextEditingContext>>['view'];
    pause(): Promise<void>;
    resume(
      beforeMount?: () => void,
    ): Promise<
      NonNullable<ReturnType<typeof getActiveTextEditingContext>>['view']
    >;
  }) => Promise<void>,
  properties?: TextCreationProperties,
) {
  const rendered = await renderWithDoc(<TextEditorOverlay />);
  const { doc } = rendered;
  const nodeId = await seedTextNode(doc, initialText);
  const authority = createWorkspaceEditAuthority({
    capabilities: { canView: true, canEdit: true },
    authorizationVersion: 'edit',
  });
  bindWorkspaceEditAuthority(doc, authority);
  try {
    act(() => useEditingStore.getState().enterEditing(nodeId, properties));
    await findProseMirror();
    await awaitWorkspaceActionsIdle(doc);
    await run({
      doc,
      nodeId,
      view: getActiveTextEditingContext()!.view,
      async pause() {
        act(() =>
          authority.update({
            capabilities: { canView: true, canEdit: false },
            authorizationVersion: 'view',
          }),
        );
        await waitFor(() =>
          expect(document.querySelector('.ProseMirror')).toBeNull(),
        );
      },
      async resume(beforeMount) {
        act(() => {
          authority.update({
            capabilities: { canView: true, canEdit: true },
            authorizationVersion: 'edit-again',
          });
          beforeMount?.();
        });
        await findProseMirror();
        return getActiveTextEditingContext()!.view;
      },
    });
  } finally {
    useEditingStore.getState().exitEditingSilently();
    rendered.unmount();
    creationPropertyMemory.resetAll();
    setCurrentDoc(null);
    await doc.destroy();
  }
}

it.each([null, []])(
  'logical text intent preserves explicit stored marks %j',
  async (marks) => {
    await withPausedTextEditor('', async ({ view, pause, resume }) => {
      act(() => view.dispatch(view.state.tr.setStoredMarks(marks)));
      await pause();
      const next = await resume();
      expect(next.state.storedMarks).toEqual(marks);
    });
  },
);

it('logical text intent maps a backward mixed selection through received Yjs text during pause', async () => {
  await withPausedTextEditor(
    'abcdef',
    async ({ doc, nodeId, view, pause, resume }) => {
      act(() => {
        const tr = view.state.tr
          .addMark(1, 3, textSchema.marks.fontSize!.create({ value: 14 }))
          .addMark(3, 7, textSchema.marks.fontSize!.create({ value: 30 }));
        view.dispatch(
          tr
            .setSelection(TextSelection.create(tr.doc, 5, 3))
            .setStoredMarks(null),
        );
      });
      const peer = await openPeerWorkspace(doc);
      try {
        const peerFragment = peer.textBody(nodeId);
        if (!(peerFragment instanceof Y.XmlFragment))
          throw new Error('Missing peer text fragment');
        const paragraph = peerFragment.get(0);
        if (!(paragraph instanceof Y.XmlElement))
          throw new Error('Missing peer paragraph');
        const text = paragraph.get(0);
        if (!(text instanceof Y.XmlText)) throw new Error('Missing peer text');
        await pause();
        text.insert(0, 'Q');
        act(() => Y.applyUpdate(doc.ydoc, peer.update()));
        const next = await resume();
        expect(next.state.doc.textContent).toBe('Qabcdef');
        expect(next.state.selection).toBeInstanceOf(TextSelection);
        expect([
          next.state.selection.anchor,
          next.state.selection.head,
        ]).toEqual([6, 4]);
        expect(next.state.storedMarks).toBeNull();
        expect(
          next.state.doc
            .nodeAt(2)
            ?.marks.find((mark) => mark.type.name === 'fontSize')?.attrs.value,
        ).toBe(14);
        expect(
          next.state.doc
            .nodeAt(4)
            ?.marks.find((mark) => mark.type.name === 'fontSize')?.attrs.value,
        ).toBe(30);
      } finally {
        await peer.destroy();
      }
    },
  );
});

it.each([false, true])(
  'typing Undo/Redo preserves content and caret with remount=%s',
  async (remount) => {
    await withPausedTextEditor(
      'abcdef',
      async ({ doc, view, pause, resume }) => {
        act(() => {
          view.dispatch(
            view.state.tr.setSelection(TextSelection.create(view.state.doc, 3)),
          );
          view.dispatch(view.state.tr.insertText('X'));
        });
        expect(view.state.doc.textContent).toBe('abXcdef');
        let next = view;
        if (remount) {
          await pause();
          next = await resume();
        }
        expect(next.state.selection.from).toBe(4);
        await act(() => doc.undo.undoAsync());
        expect(next.state.doc.textContent).toBe('abcdef');
        expect(next.state.selection.from).toBe(3);
        await act(() => doc.undo.redoAsync());
        expect(next.state.doc.textContent).toBe('abXcdef');
        expect(next.state.selection.from).toBe(4);
      },
    );
  },
);

it('logical text intent is discarded by a genuine new entry on the same node', async () => {
  await withPausedTextEditor('', async ({ nodeId, view, pause, resume }) => {
    act(() =>
      view.dispatch(
        view.state.tr.setStoredMarks([
          textSchema.marks.fontSize!.create({ value: 14 }),
        ]),
      ),
    );
    await pause();
    const next = await resume(() =>
      useEditingStore.getState().enterEditing(nodeId, {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontSize: 44,
      }),
    );
    expect(
      next.state.storedMarks?.find((mark) => mark.type.name === 'fontSize')
        ?.attrs.value,
    ).toBe(44);
  });
});

it.each([false, true])(
  'received text styles stay passive with physical remount=%s',
  async (remount) => {
    await withPausedTextEditor(
      'abcdef',
      async ({ doc, nodeId, view, pause, resume }) => {
        act(() => {
          const tr = view.state.tr.addMark(
            1,
            7,
            textSchema.marks.fontSize!.create({ value: 30 }),
          );
          view.dispatch(
            tr
              .setSelection(TextSelection.create(tr.doc, 3))
              .setStoredMarks(null),
          );
        });
        expect(creationPropertyMemory.get('text').fontSize).toBe(30);
        const peer = await openPeerWorkspace(doc);
        try {
          const target = peer.textBody(nodeId);
          if (!(target instanceof Y.XmlFragment))
            throw new Error('Missing peer fragment');
          const paragraph = target.get(0);
          if (!(paragraph instanceof Y.XmlElement))
            throw new Error('Missing peer paragraph');
          const text = paragraph.get(0);
          if (!(text instanceof Y.XmlText))
            throw new Error('Missing peer text');
          if (remount) await pause();
          text.format(0, text.length, { fontSize: { value: 48 } });
          act(() => Y.applyUpdate(doc.ydoc, peer.update()));
          const next = remount ? await resume() : view;
          expect(
            next.state.selection.$from
              .marks()
              .find((mark) => mark.type.name === 'fontSize')?.attrs.value,
          ).toBe(48);
          expect(creationPropertyMemory.get('text').fontSize).toBe(30);
        } finally {
          await peer.destroy();
        }
      },
    );
  },
);

it('pauses real ProseMirror typing when the native journal is blocked, without throwing from a Yjs transaction', async () => {
  const { WorkspaceDoc } = await import('@repo/workspace');
  const { localLibraryFixture } =
    await import('../features/workspace-runtime/_library');
  const { WorkspaceWriteError } = await import('@repo/workspace/persistence');
  const { createLocalWorkspaceEditAuthority } =
    await import('@/features/editor/core/workspace/workspaceEditAuthority');
  const lib = localLibraryFixture();
  let full = false;
  const append = lib.journal.append;
  lib.journal.append = async (input) => {
    if (full) throw new WorkspaceWriteError('not-committed', 'DISK_FULL');
    return append(input);
  };
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
  });
  setCurrentDoc(doc);
  const nodeId = await seedTextNode(doc, 'Original');
  const scene = registerLiveTestScene(doc);
  const authority = createLocalWorkspaceEditAuthority(doc);
  bindWorkspaceEditAuthority(doc, authority);
  const rendered = render(
    <WorkspaceDocProvider value={doc}>
      <TextEditorOverlay />
    </WorkspaceDocProvider>,
  );
  try {
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();
    const editor = useTextEditMode.getState().mountedEditor!.view;
    await doc.flushPersistence();
    full = true;
    await act(async () => {
      editor.dispatch(editor.state.tr.insertText('Accepted', 1));
      await expect(doc.flushPersistence()).rejects.toThrow();
      expect(authority.getSnapshot().status).toBe('view');
      expect(editor.editable).toBe(false);
      const revision = doc.getRevision();
      editor.dispatch(editor.state.tr.insertText('Denied', 1));
      expect(doc.getRevision()).toBe(revision);
    });
    expect(editor.state.doc.textContent).toBe('AcceptedOriginal');
  } finally {
    full = false;
    rendered.unmount();
    scene.release();
    setCurrentDoc(null);
    await doc.flushPersistence();
    await doc.destroy();
  }
});
