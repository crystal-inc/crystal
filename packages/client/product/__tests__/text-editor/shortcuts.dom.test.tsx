/**
 * Text-edit keyboard shortcuts — Task 9 covered Cmd+I (italic); Task 10 adds
 * Cmd+B / Cmd+U / Cmd+Shift+X on top of the same `setupTextNode` helper.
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
 *    dispatch the toggle commands directly through the live view. This is the
 *    same workaround editorMount.cursor.dom.test.tsx uses for selection
 *    extension.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { TextSelection } from 'prosemirror-state';
import { renderWithDoc } from '../_test-utils';
import {
  textSchema,
  setTextAlign,
  toggleBold,
  toggleItalic,
  toggleStrike,
  toggleUnderline,
} from '@repo/engine/nodes';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';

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
    const el = document.querySelector<HTMLElement>(
      '.ProseMirror[contenteditable="true"]',
    );
    if (el) return el;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('ProseMirror editable did not mount');
}

function getInlineMarks(
  fragment: Y.XmlFragment,
): Array<{ type: string; attrs?: { value?: unknown } }> {
  const json = yXmlFragmentToProsemirrorJSON(fragment) as {
    content: Array<{
      content?: Array<{
        type: string;
        marks?: Array<{ type: string; attrs?: { value?: unknown } }>;
      }>;
    }>;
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
    (document as Document & { elementFromPoint: () => null }).elementFromPoint =
      () => null;
  }
  // PM's scrollToSelection runs after every transaction and calls
  // `getClientRects()` on text nodes; jsdom returns DOMRectList for elements
  // but stubs are missing on Text nodes. Provide an empty DOMRectList-like.
  if (typeof Range !== 'undefined') {
    const emptyRects = (): DOMRectList =>
      ({
        length: 0,
        item: () => null,
        [Symbol.iterator]: function* () {},
      }) as unknown as DOMRectList;
    Range.prototype.getClientRects = emptyRects;
    Range.prototype.getBoundingClientRect = (() =>
      new DOMRect(0, 0, 0, 0)) as Range['getBoundingClientRect'];
  }
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

describe('text-editor shortcuts', () => {
  it('Enter creates a new paragraph represented as LF in plain text', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'A');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(
      view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)),
    );

    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    editable.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);

    view.dispatch(view.state.tr.insertText('B'));
    const json = yXmlFragmentToProsemirrorJSON(getFragment()) as {
      content?: Array<{ content?: Array<{ text?: string }> }>;
    };
    const plainText = (json.content ?? [])
      .map((paragraph) =>
        (paragraph.content ?? []).map((inline) => inline.text ?? '').join(''),
      )
      .join('\n');

    expect(json.content).toHaveLength(2);
    expect(plainText).toBe('A\nB');
  });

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
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    // First Cmd+I — italic ON.
    toggleItalic(getFragment)(view.state, view.dispatch, view);

    const marksOn = getInlineMarks(getFragment());
    const italicMark = marksOn.find((m) => m.type === 'fontStyle');
    expect(italicMark?.attrs?.value).toBe('italic');

    // Second Cmd+I — italic OFF. `toggleItalic` now goes through
    // `setMarkValue` (commands.ts), which removes the existing fontStyle
    // mark then adds a new one with `value: 'normal'` — value-carrying
    // marks replace their value instead of getting stripped.
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );
    toggleItalic(getFragment)(view.state, view.dispatch, view);

    const marksOff = getInlineMarks(getFragment());
    const italicMarkOff = marksOff.find((m) => m.type === 'fontStyle');
    expect(italicMarkOff?.attrs?.value).toBe('normal');
  });

  it('Cmd+B toggles fontWeight 700 on the current selection', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    // First Cmd+B — bold ON (fontWeight: 700).
    toggleBold(getFragment)(view.state, view.dispatch, view);

    const marksOn = getInlineMarks(getFragment());
    const boldMark = marksOn.find((m) => m.type === 'fontWeight');
    expect(boldMark?.attrs?.value).toBe(700);

    // Second Cmd+B — bold OFF. `toggleBold` now goes through
    // `setMarkValue` (commands.ts), which replaces the fontWeight value
    // with `400` (regular) instead of stripping the mark — value-carrying
    // marks own their "off" state through the value, not through absence.
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );
    toggleBold(getFragment)(view.state, view.dispatch, view);

    const marksOff = getInlineMarks(getFragment());
    const boldMarkOff = marksOff.find((m) => m.type === 'fontWeight');
    expect(boldMarkOff?.attrs?.value).toBe(400);
  });

  it('Cmd+U cycles textDecoration: none → underline → none', async () => {
    // Pins the actual cycle in toggleUnderline (commands.ts):
    //   none             → underline
    //   underline        → none
    //   strike           → underline-strike
    //   underline-strike → strike
    // Starting from a fresh node (no decoration), the simple two-step toggle
    // is none → underline → none. The combined `underline-strike` branch is
    // exercised by `Cmd+U after Cmd+Shift+X composes underline + strike`
    // below.
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    // First Cmd+U — none → underline.
    toggleUnderline(getFragment)(view.state, view.dispatch, view);

    const marksOn = getInlineMarks(getFragment());
    const underlineMark = marksOn.find((m) => m.type === 'textDecoration');
    expect(underlineMark?.attrs?.value).toBe('underline');

    // Second Cmd+U — underline → none. `toggleUnderline` now replaces the
    // mark value (via setMarkValue) instead of stripping the mark, so the
    // textDecoration mark stays on the run with `value: 'none'`.
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );
    toggleUnderline(getFragment)(view.state, view.dispatch, view);

    const marksOff = getInlineMarks(getFragment());
    const underlineMarkOff = marksOff.find((m) => m.type === 'textDecoration');
    expect(underlineMarkOff?.attrs?.value).toBe('none');
  });

  it('Cmd+Shift+X cycles textDecoration: none → strike → none', async () => {
    // Pins the actual cycle in toggleStrike (commands.ts):
    //   none             → strike
    //   strike           → none
    //   underline        → underline-strike
    //   underline-strike → underline
    // Starting from a fresh node, the simple two-step toggle is
    // none → strike → none. The cross-state branches are exercised by the
    // combined test below.
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    // First Cmd+Shift+X — none → strike.
    toggleStrike(getFragment)(view.state, view.dispatch, view);

    const marksOn = getInlineMarks(getFragment());
    const strikeMark = marksOn.find((m) => m.type === 'textDecoration');
    expect(strikeMark?.attrs?.value).toBe('strike');

    // Second Cmd+Shift+X — strike → none. `toggleStrike` replaces the
    // textDecoration value instead of stripping the mark.
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );
    toggleStrike(getFragment)(view.state, view.dispatch, view);

    const marksOff = getInlineMarks(getFragment());
    const strikeMarkOff = marksOff.find((m) => m.type === 'textDecoration');
    expect(strikeMarkOff?.attrs?.value).toBe('none');
  });

  // ---------------------------------------------------------------------------
  // Paragraph alignment shortcuts — Cmd+L / Cmd+E / Cmd+R / Cmd+Shift+J
  //
  // `setTextAlign` is the shared primitive (engine `commands.ts`); both the
  // keymap and the property-panel alignment button call it. The tests dispatch
  // it directly through the live PM view, the same way the toggle-mark tests
  // above call the command function, to stay deterministic under jsdom.
  // ---------------------------------------------------------------------------

  function readParagraphAlign(fragment: Y.XmlFragment): unknown {
    const json = yXmlFragmentToProsemirrorJSON(fragment) as {
      content: Array<{ attrs?: { textAlign?: unknown } }>;
    };
    return json.content[0]?.attrs?.textAlign;
  }

  it('Cmd+L sets paragraph textAlign to left', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    // Seed a non-default value first so the assertion is meaningful — paragraph
    // defaults to 'left', so without this we'd be asserting the default.
    const fragment = getFragment();
    setTextAlign(() => fragment, 'center')(view.state, view.dispatch);
    expect(readParagraphAlign(getFragment())).toBe('center');

    setTextAlign(() => fragment, 'left')(view.state, view.dispatch);
    expect(readParagraphAlign(getFragment())).toBe('left');
  });

  it('Cmd+E sets paragraph textAlign to center', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    setTextAlign(() => getFragment(), 'center')(view.state, view.dispatch);
    expect(readParagraphAlign(getFragment())).toBe('center');
  });

  it('Cmd+R sets paragraph textAlign to right', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    setTextAlign(() => getFragment(), 'right')(view.state, view.dispatch);
    expect(readParagraphAlign(getFragment())).toBe('right');
  });

  it('Cmd+Shift+J sets paragraph textAlign to justify', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, 0, docSize),
      ),
    );

    setTextAlign(() => getFragment(), 'justify')(view.state, view.dispatch);
    expect(readParagraphAlign(getFragment())).toBe('justify');
  });

  it('Cmd+U after Cmd+Shift+X composes underline + strike via the cycle', async () => {
    // Exercises the `strike → underline-strike` cross-state branch in
    // `toggleUnderline`'s switch statement. After the commands.ts move to
    // `setMarkValue` (which uses removeMark + addMark instead of
    // `toggleMark`'s strip-on-type-match), the new attrs actually land, so
    // toggling underline ON top of an existing strike composes the two
    // decorations instead of stripping the mark.
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);

    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    const docSize = view.state.doc.content.size;
    const selectAll = (): void => {
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, 0, docSize),
        ),
      );
    };

    const readDecoration = (): unknown => {
      const marks = getInlineMarks(getFragment());
      const m = marks.find((mk) => mk.type === 'textDecoration');
      return m?.attrs?.value ?? 'none';
    };

    selectAll();
    toggleStrike(getFragment)(view.state, view.dispatch, view);
    expect(readDecoration()).toBe('strike');

    selectAll();
    toggleUnderline(getFragment)(view.state, view.dispatch, view);
    // strike → underline-strike, per the cycle in commands.ts.
    expect(readDecoration()).toBe('underline-strike');
  });
});
