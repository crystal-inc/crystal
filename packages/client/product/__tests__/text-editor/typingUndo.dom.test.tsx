/**
 * Unified undo: PM text edits land on the workspace `doc.undo` stack via
 * `ySyncPluginKey` being in `trackedOrigins`. cmd+z after a typing burst
 * reverts the fragment AND keeps editing active on the same node.
 *
 * Without this wiring (the pre-refactor state), `ySyncPlugin` wrote to yjs
 * with its own plugin-key origin, which wasn't in `trackedOrigins` —
 * typing was silently NOT undoable. doc.undo.undo() would have either
 * no-op'd or popped an unrelated app-level atomic.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { renderWithDoc } from '../_test-utils';
import { textSchema } from '@repo/engine/nodes';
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

async function seedTextNode(
  doc: Awaited<ReturnType<typeof renderWithDoc>>['doc'],
  initialText: string,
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
        doc: makeFragmentWithText(initialText),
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
  if (!('elementFromPoint' in document)) {
    (document as Document & { elementFromPoint: () => null }).elementFromPoint =
      () => null;
  }
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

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

/** Read the current PM fragment's text content via JSON walk. */
function fragmentText(fragment: Y.XmlFragment): string {
  const json = yXmlFragmentToProsemirrorJSON(fragment) as {
    content?: Array<{ content?: Array<{ text?: string }> }>;
  };
  const para = json.content?.[0];
  return para?.content?.map((n) => n.text ?? '').join('') ?? '';
}

describe('text-editor — unified undo via doc.undo (ySyncPluginKey in trackedOrigins)', () => {
  it('typing then cmd+z reverts the text fragment but keeps editing active', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();
    // Settle the enterEditing atomic onto the undo stack so the first
    // post-enter typing is a fresh stack item (atomic.open() calls
    // stopCapturing — the next tracked write starts a new entry).
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const view = useTextEditMode.getState().mountedEditor!.view;
    const fragment = doc.getPages()[0]!.sceneGraph.getNode(nodeId)!.components
      .text!.doc;
    // Pre-conditions: doc has "Hi", editing on, undo has the "Enter editing"
    // entry from the explicit enterEditing call above.
    expect(fragmentText(fragment)).toBe('Hi');
    expect(useEditingStore.getState().nodeId).toBe(nodeId);
    const undoDepthBeforeType = doc.undo.undoStackLength;

    // Type a character through PM (replaces the AllSelection that mount()
    // installs when text already exists). One PM transaction → one tracked
    // Yjs transaction (ySyncPluginKey origin, now in trackedOrigins).
    view.dispatch(view.state.tr.insertText('!'));
    expect(fragmentText(fragment)).toBe('!');
    expect(doc.undo.undoStackLength).toBe(undoDepthBeforeType + 1);

    // cmd+z — drives the SAME doc.undo the canvas uses.
    doc.undo.undo();

    // PM reverse-syncs the fragment, undo entry pops. Editing stays active.
    expect(fragmentText(fragment)).toBe('Hi');
    expect(useEditingStore.getState().nodeId).toBe(nodeId);
    expect(doc.undo.undoStackLength).toBe(undoDepthBeforeType);
  });

  it('second cmd+z (after undoing typing) reverts "Enter editing" — unified stack', async () => {
    const { doc } = await renderWithDoc(<TextEditorOverlay />);
    const nodeId = await seedTextNode(doc, 'Hi');
    useEditingStore.getState().enterEditing(nodeId);
    await findProseMirror();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const view = useTextEditMode.getState().mountedEditor!.view;
    view.dispatch(view.state.tr.insertText('x'));

    // First undo: typing reverted, still editing.
    doc.undo.undo();
    expect(useEditingStore.getState().nodeId).toBe(nodeId);

    // Second undo: "Enter editing" reverted → editing exits via the
    // yEditingSessions bridge.
    doc.undo.undo();
    expect(useEditingStore.getState().nodeId).toBeNull();
  });
});
