/**
 * Text editing through the mounted ProseMirror view and its persisted Yjs body.
 * Enter uses the real browser event. Formatting uses the same Engine commands
 * as the shortcut bindings and the inspector. jsdom does not reliably match
 * ProseMirror's host-specific Mod keys, so these checks call the commands on
 * the live editor and inspect the authored fragment.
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

  it('persists italic and bold and replaces each value when toggled off', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    for (const [command, mark, on, off] of [
      [toggleItalic, 'fontStyle', 'italic', 'normal'],
      [toggleBold, 'fontWeight', 700, 400],
    ] as const) {
      for (const expected of [on, off]) {
        const current = view.state.doc;
        view.dispatch(
          view.state.tr.setSelection(
            TextSelection.create(current, 0, current.content.size),
          ),
        );
        command(getFragment)(view.state, view.dispatch, view);
        expect(
          getInlineMarks(getFragment()).find((item) => item.type === mark)
            ?.attrs?.value,
        ).toBe(expected);
      }
    }
  });

  it('persists underline on a fresh text node and writes an explicit none when toggled off', async () => {
    // Pins the actual cycle in toggleUnderline (commands.ts):
    //   none             → underline
    //   underline        → none
    //   strike           → underline-strike
    //   underline-strike → strike
    // Starting from a fresh node (no decoration), the simple two-step toggle
    // is none → underline → none. The strike cycle below exercises composition.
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

  it('persists strike on a fresh text node, turns it off, and composes it with underline', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    for (const [command, value] of [
      [toggleStrike, 'strike'],
      [toggleStrike, 'none'],
      [toggleStrike, 'strike'],
      [toggleUnderline, 'underline-strike'],
    ] as const) {
      const current = view.state.doc;
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(current, 0, current.content.size),
        ),
      );
      command(getFragment)(view.state, view.dispatch, view);
      expect(
        getInlineMarks(getFragment()).find(
          (item) => item.type === 'textDecoration',
        )?.attrs?.value,
      ).toBe(value);
    }
  });

  function readParagraphAlign(fragment: Y.XmlFragment): unknown {
    const json = yXmlFragmentToProsemirrorJSON(fragment) as {
      content: Array<{ attrs?: { textAlign?: unknown } }>;
    };
    return json.content[0]?.attrs?.textAlign;
  }

  it('writes each paragraph alignment, including a return to the default left value', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const { nodeId, getFragment } = await setupTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);
    const editable = await findProseMirror();
    editable.focus();

    const view = useTextEditMode.getState().mountedEditor!.view;
    for (const alignment of ['center', 'left', 'right', 'justify'] as const) {
      const current = view.state.doc;
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(current, 0, current.content.size),
        ),
      );
      setTextAlign(getFragment, alignment)(view.state, view.dispatch);
      expect(readParagraphAlign(getFragment())).toBe(alignment);
    }
  });
});
