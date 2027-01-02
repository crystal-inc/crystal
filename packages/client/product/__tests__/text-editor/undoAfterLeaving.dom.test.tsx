/**
 * Undo after a text was typed in and left: one Cmd+Z brings the text back in
 * its old style, and the panel shows that style.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type LineHeightValue,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { renderWithDoc } from '../_test-utils';
import { useResolvedNodeTargets } from '../_sceneTargetTestUtils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useText } from '@/features/editor/ui/properties/hooks/useText';
import { useTextEditMode } from '@/features/text-editor/editMode';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';

const LINE_HEIGHT: LineHeightValue = { unit: 'px', value: 120 };
const HEADING = [
  { type: 'fontSize', attrs: { value: 102 } },
  { type: 'fontWeight', attrs: { value: 600 } },
  { type: 'lineHeight', attrs: { value: LINE_HEIGHT } },
  { type: 'letterSpacing', attrs: { value: { unit: 'percent', value: -6 } } },
];
const HEADING_STYLE = {
  fontSize: 102,
  fontWeight: 600,
  lineHeight: LINE_HEIGHT,
  letterSpacing: { unit: 'percent' as const, value: -6 },
};

function Editor({ id }: { id: string }) {
  useUndoSelectionSidecar(useWorkspaceDoc());
  const style = useText(useResolvedNodeTargets([id]));
  return (
    <>
      <output aria-label='Panel'>{JSON.stringify(style)}</output>
      <TextEditorOverlay />
    </>
  );
}

/** What the panel shows for the text. */
const panel = (): unknown =>
  JSON.parse(screen.getByLabelText('Panel').textContent!);

/** A selected heading, or with `text` null an empty page to draw one on. */
async function openHeading(text: string | null) {
  const node = createNode('text');
  const { doc } = await renderWithDoc(<Editor id={node.id} />, {
    setup: (opened) => {
      const graph = opened.getPages()[0]!.sceneGraph;
      useSceneStore.setState({ graph } as never);
      if (text === null) return;
      graph.addNode(node);
      graph.editTextBody(node.id, (body) =>
        body.replaceContent({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text, marks: HEADING }],
            },
          ],
        }),
      );
    },
  });
  if (text !== null) doc.undo.clear();
  const graph = doc.getPages()[0]!.sceneGraph;
  const editing = () => useEditingStore.getState().nodeId === node.id;
  const select = () =>
    act(() => useSelectionStore.getState().select(nodeSceneTarget(node.id)));
  if (text !== null) select();
  return {
    doc,
    node,
    graph,
    editing,
    select,
    shown: () => graph.textBodyFragment(node.id)?.toString() ?? null,
    async enter(style?: TextCreationProperties) {
      act(() => useEditingStore.getState().enterEditing(node.id, style));
      await waitFor(() => {
        expect(useTextEditMode.getState().mountedEditor).not.toBeNull();
        expect(doc.getLocalEditingNodeId()).toBe(node.id);
      });
    },
    type(text: string) {
      const { view } = useTextEditMode.getState().mountedEditor!;
      act(() => view.dispatch(view.state.tr.insertText(text)));
    },
    async leave() {
      act(() => useEditingStore.getState().exitEditing());
      await waitFor(() => expect(doc.getLocalEditingNodeId()).toBeNull());
    },
    async undo() {
      await act(() => doc.undo.undoAsync());
    },
    async redo() {
      await act(() => doc.undo.redoAsync());
    },
  };
}

afterEach(() => {
  cleanup();
  act(() => {
    useEditingStore.getState().exitEditingSilently();
    useSelectionStore.getState().clearSelection();
    useToolStore.getState().setTool('move');
    useSceneStore.setState({ graph: null } as never);
  });
});

describe('undo after leaving a text', () => {
  it('brings a retyped heading back with one undo, and the panel shows its style', async () => {
    const heading = await openHeading('Heading');
    const before = heading.shown();
    expect(panel()).toMatchObject(HEADING_STYLE);
    await heading.enter();
    heading.type('abc');
    await heading.leave();
    const typed = heading.shown();
    expect(typed).toContain('abc');

    await heading.undo();

    expect(heading.shown()).toBe(before);
    expect(panel()).toMatchObject(HEADING_STYLE);

    await heading.redo();
    expect(heading.shown()).toBe(typed);
    expect(heading.editing()).toBe(false);
    expect(panel()).toMatchObject(HEADING_STYLE);
  });

  it('types on in the style of the text an undo reopened', async () => {
    const heading = await openHeading('Heading');
    await heading.enter();
    heading.type('abc');
    await heading.leave();
    await heading.undo();
    expect(heading.editing()).toBe(true);

    heading.type('x');

    expect(panel()).toMatchObject(HEADING_STYLE);
    await heading.leave();
    expect(panel()).toMatchObject(HEADING_STYLE);
  });

  it('keeps redo when the reopened text is left as it is', async () => {
    const heading = await openHeading('Heading');
    await heading.enter();
    heading.type('abc');
    await heading.leave();
    const typed = heading.shown();
    await heading.undo();
    await heading.leave();

    await heading.redo();

    expect(heading.shown()).toBe(typed);
    expect(heading.editing()).toBe(false);
  });

  it('selects the text it opens, whatever was selected when it was redone', async () => {
    const heading = await openHeading('Heading');
    const other = createNode('rect');
    act(() => heading.graph.addNode(other));
    heading.doc.undo.clear();
    await heading.enter();
    heading.type('abc');
    await heading.leave();
    await heading.undo();
    await heading.leave();
    act(() => useSelectionStore.getState().select(nodeSceneTarget(other.id)));
    await heading.redo();

    await heading.undo();

    expect(heading.editing()).toBe(true);
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual([nodeSceneTarget(heading.node.id)]);
  });

  it('adds no step for a text entered and left without a change', async () => {
    const heading = await openHeading('Heading');
    await heading.doc.atomic('Move', () =>
      heading.graph.updateComponent(heading.node.id, 'transform', { x: 40 }),
    );
    await heading.enter();
    await heading.leave();

    await heading.undo();

    expect(heading.graph.getNode(heading.node.id)!.components.transform.x).toBe(
      heading.node.components.transform.x,
    );
    expect(heading.editing()).toBe(false);
  });

  /** A text drawn on an empty page and typed in, still open. */
  async function typeNewText(...words: string[]) {
    const text = await openHeading(null);
    await text.doc.atomic('Create text', () => text.graph.addNode(text.node));
    text.select();
    await text.enter();
    for (const typed of words) {
      text.type(typed);
      text.doc.undo.stopCapturing();
    }
    return text;
  }
  async function drawText(...words: string[]) {
    const text = await typeNewText(...words);
    await text.leave();
    return text;
  }

  it('gives back an emptied text open for typing, and leaving it takes it away again', async () => {
    const text = await drawText('abc');

    await text.undo();

    expect(text.shown()).not.toContain('abc');
    expect(text.editing()).toBe(true);

    await text.leave();
    expect(text.shown()).toBeNull();
  });

  it('takes an emptied text away when a tool is picked instead', async () => {
    const text = await drawText('abc');
    await text.undo();

    act(() => useToolStore.getState().setTool('frame'));

    await waitFor(() => expect(text.shown()).toBeNull());
    await text.redo();
    expect(text.shown()).toContain('abc');
  });

  it('brings the words back with one redo after the emptied text was left', async () => {
    const text = await drawText('abc');
    await text.undo();
    await text.leave();
    expect(text.doc.undo.canRedo()).toBe(true);

    await text.redo();

    expect(text.shown()).toContain('abc');
    expect(text.editing()).toBe(false);
    expect(text.doc.undo.canRedo()).toBe(false);

    // The steps are the ones from before: undo empties and opens it again.
    await text.undo();
    expect(text.shown()).not.toContain('abc');
    expect(text.editing()).toBe(true);
  });

  it('opens the emptied text again with undo, and redo still has the words', async () => {
    const text = await drawText('abc');
    await text.undo();
    await text.leave();

    await text.undo();

    expect(text.shown()).not.toContain('abc');
    expect(text.editing()).toBe(true);
    await text.redo();
    expect(text.shown()).toContain('abc');
    expect(text.editing()).toBe(false);
  });

  it('brings every typed part back in order after the emptied text was left', async () => {
    const text = await drawText('one ', 'two');
    await text.undo();
    await text.undo();
    await text.leave();
    expect(text.shown()).toBeNull();

    await text.redo();
    expect(text.shown()).toContain('one ');
    expect(text.shown()).not.toContain('two');

    await text.redo();
    expect(text.shown()).toContain('one two');
    expect(text.editing()).toBe(false);
  });

  it('drops the words for good once something else was changed', async () => {
    const text = await drawText('abc');
    await text.undo();
    await text.leave();
    const other = createNode('rect');
    await act(() => text.doc.atomic('Add', () => text.graph.addNode(other)));
    expect(text.doc.undo.canRedo()).toBe(false);

    await text.undo();
    await text.undo();
    expect(text.shown()).not.toContain('abc');
    await text.redo();
    expect(text.shown()).toBeNull();
    await text.redo();
    expect(text.graph.getNode(other.id)).toBeDefined();
  });

  it('leaves no empty text when the undo still waits for another action', async () => {
    const text = await typeNewText('abc');
    let finish!: () => void;
    const running = text.doc.atomic(
      'Slow',
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await waitFor(() => expect(finish).toBeDefined());
    const undone = text.doc.undo.undoAsync();
    act(() => useEditingStore.getState().exitEditing());
    // The words are still there: only the waiting undo takes them.
    expect(text.shown()).toContain('abc');

    await act(async () => {
      finish();
      await running;
      await undone;
    });

    await waitFor(() => expect(text.shown()).toBeNull());
    expect(text.doc.getLocalEditingNodeId()).toBeNull();
    await text.redo();
    expect(text.shown()).toContain('abc');
  });

  describe('an empty text', () => {
    const DRAWN: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      ...HEADING_STYLE,
    };
    async function draw(typed = 'abc') {
      const text = await openHeading(null);
      await text.doc.atomic('Create text', () => text.graph.addNode(text.node));
      text.select();
      await text.enter(DRAWN);
      expect(panel()).toMatchObject(HEADING_STYLE);
      if (typed) text.type(typed);
      return text;
    }
    const selected = () => [
      ...useSelectionStore.getState().selection.targets.values(),
    ];

    it('stays in the style it was drawn in when undo takes its words while it is open', async () => {
      const text = await draw();

      await text.undo();

      expect(text.shown()).not.toContain('abc');
      expect(text.editing()).toBe(true);
      expect(panel()).toMatchObject(HEADING_STYLE);
      text.type('x');
      expect(panel()).toMatchObject(HEADING_STYLE);
    });

    it('stays in the style it was drawn in when undo opens it again', async () => {
      const text = await draw();
      await text.leave();
      while (text.shown()?.includes('abc')) await text.undo();

      expect(text.editing()).toBe(true);
      expect(selected()).toEqual([nodeSceneTarget(text.node.id)]);
      expect(panel()).toMatchObject(HEADING_STYLE);
      text.type('x');
      expect(panel()).toMatchObject(HEADING_STYLE);
    });

    it('stays in the style chosen while it was empty', async () => {
      const text = await draw('');
      const { view } = useTextEditMode.getState().mountedEditor!;
      const size = textSchema.marks.fontSize!.create({ value: 40 });
      act(() =>
        view.dispatch(
          view.state.tr.setStoredMarks(size.addToSet(view.state.storedMarks!)),
        ),
      );
      text.type('abc');
      await text.leave();

      await text.undo();

      expect(text.shown()).not.toContain('abc');
      expect(panel()).toMatchObject({ ...HEADING_STYLE, fontSize: 40 });
    });

    it('stays selected and in its style after it was removed and brought back', async () => {
      const text = await draw();
      await text.leave();
      await text.undo();
      await text.leave();
      act(() => useSelectionStore.getState().clearSelection());
      await text.redo();
      expect(selected()).toEqual([nodeSceneTarget(text.node.id)]);

      await text.undo();

      expect(text.editing()).toBe(true);
      expect(selected()).toEqual([nodeSceneTarget(text.node.id)]);
      expect(panel()).toMatchObject(HEADING_STYLE);
      text.type('x');
      expect(panel()).toMatchObject(HEADING_STYLE);
    });
  });
});
