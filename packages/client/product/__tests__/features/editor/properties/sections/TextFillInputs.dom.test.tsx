import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { textSchema, textFragmentToPmJson } from '@repo/engine/nodes';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import {
  clearActiveTextEditingContext,
  setActiveTextEditingContext,
  notifyActiveTextEditingContextChanged,
} from '@/features/text-editor/activeContext';
import { rgbaToHex8 } from '@repo/paint';
import { textFills } from '@test/_textFills';
import { readTextFillRuns } from '@repo/engine/nodes';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  applyMarkToYFragment,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../../_test-utils';

const views: EditorView[] = [];
afterEach(() => {
  cleanup();
  clearActiveTextEditingContext();
  views.splice(0).forEach((view) => view.destroy());
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
  clearLiveTestScene();
});

/** Two text layers; `two-tone` carries a red second run when asked. */
function seed(options: { twoTone?: boolean } = {}) {
  return (doc: WorkspaceDoc) => {
    const graph = attachLiveTestScene(doc).sceneGraph;
    for (const id of ['a', 'b']) {
      const text = createTestNode('text');
      text.id = id;
      setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
      if (options.twoTone && id === 'a') {
        applyMarkToYFragment(
          text.components.text!.doc,
          'fills',
          textFills('#ff0000ff'),
          {
            range: { from: 5, to: 9 },
          },
        );
      }
      graph.addNode(text);
    }
  };
}

/** Read effective Fill data through the engine's public text scope reader. */
function runFills(doc: WorkspaceDoc, id: string) {
  const node = doc.getPages()[0]!.sceneGraph.getNode(id)!;
  return readTextFillRuns(
    node.components.text!.doc,
    node.components.fills?.fills ?? [],
  ).map((run) => run.fills);
}

const render = (ids: string[], options?: { twoTone?: boolean }) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={ids} component={FillInputs} />,
    { setup: seed(options) },
  );

describe('FillInputs — text paint', () => {
  it('shows the colour unmarked text paints, and its opacity', async () => {
    await render(['a']);
    expect(
      screen
        .getByRole('button', { name: 'Fill 1 color' })
        .getAttribute('value'),
    ).toBe('#000000');
    expect(
      (screen.getByLabelText('Fill 1 opacity') as HTMLInputElement).value,
    ).toBe('100');
  });

  it('a new colour lands on every run of every selected text as one undo entry', async () => {
    const { doc, user } = await render(['a', 'b'], { twoTone: true });
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;

    await user.click(
      screen.getByRole('button', { name: 'Choose paint for mixed selection' }),
    );
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '3366CC{Enter}');

    await waitFor(() => {
      for (const id of ['a', 'b'])
        expect(
          runFills(doc, id).map((fills) =>
            fills.map((fill) =>
              fill.paint.type === 'solid' ? rgbaToHex8(fill.paint.color) : null,
            ),
          ),
        ).toEqual([['#3366ccff']]);
    });
    expect(runFills(doc, 'a')).toHaveLength(1);
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    act(() => doc.undo.undo());
    await waitFor(() =>
      expect(runFills(doc, 'a').map((fills) => fills[0]!.paint)).toEqual([
        textFills('#000000')[0]!.paint,
        textFills('#ff0000')[0]!.paint,
      ]),
    );
  });

  it('edits a Mixed selected fragment through the picker and restores both ranges with undo/redo', async () => {
    const { doc, user } = await render(['a'], { twoTone: true });
    const node = doc.getPages()[0]!.sceneGraph.getNode('a')!;
    const fragment = node.components.text!.doc;
    const pm = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        schema: textSchema,
        doc: pm,
        selection: TextSelection.create(pm, 3, 7),
      }),
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
        notifyActiveTextEditingContextChanged();
      },
    });
    views.push(view);
    act(() => {
      useEditingStore.setState({
        nodeId: 'a',
        cursorPos: 3,
        selectionStart: 3,
        selectionEnd: 7,
      });
      setActiveTextEditingContext({ nodeId: 'a', fragment, view });
    });
    expect(screen.getByText('Mixed')).toBeTruthy();
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;
    await user.click(
      screen.getByRole('button', { name: 'Choose paint for mixed selection' }),
    );
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '22CC88{Enter}');
    const effectiveRuns = () => {
      const text = doc.getPages()[0]!.sceneGraph.getNode('a')!;
      return readTextFillRuns(
        text.components.text!.doc,
        text.components.fills!.fills,
      ).map((run) => ({
        from: run.from,
        to: run.to,
        color:
          run.fills[0]!.paint.type === 'solid'
            ? rgbaToHex8(run.fills[0]!.paint.color)
            : null,
      }));
    };
    const edited = [
      { from: 1, to: 3, color: '#000000ff' },
      { from: 3, to: 7, color: '#22cc88ff' },
      { from: 7, to: 9, color: '#ff0000ff' },
    ];
    await waitFor(() => expect(effectiveRuns()).toEqual(edited));
    expect(doc.undo.undoStackLength).toBe(depth + 1);
    await user.keyboard('{Escape}');
    act(() => doc.undo.undo());
    await waitFor(() =>
      expect(effectiveRuns()).toEqual([
        { from: 1, to: 5, color: '#000000ff' },
        { from: 5, to: 9, color: '#ff0000ff' },
      ]),
    );
    act(() => doc.undo.redo());
    await waitFor(() => expect(effectiveRuns()).toEqual(edited));
  });

  it('a new opacity updates text Fill while retaining its paint as one undo entry', async () => {
    const { doc, user } = await render(['a']);
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;

    const opacity = screen.getByLabelText('Fill 1 opacity');
    await user.click(opacity);
    await user.clear(opacity);
    await user.type(opacity, '40{Enter}');

    await waitFor(() =>
      expect(runFills(doc, 'a').map((fills) => fills[0]!.opacity)).toEqual([
        0.4,
      ]),
    );
    // The colour itself is left as it was.
    expect(runFills(doc, 'a').map((fills) => fills[0]!.paint)).toEqual([
      textFills('#000000')[0]!.paint,
    ]);
    expect(doc.undo.undoStackLength).toBe(depth + 1);
  });

  it('shows Mixed for different run fills and retains their shared opacity', async () => {
    const { doc } = await render(['a'], { twoTone: true });
    expect(
      screen.getByRole('button', { name: 'Choose paint for mixed selection' }),
    ).toBeTruthy();
    expect(screen.getByText('Mixed')).toBeTruthy();
    expect(runFills(doc, 'a').map((fills) => fills[0]!.opacity)).toEqual([
      1, 1,
    ]);
    expect(screen.queryByLabelText('Fill 1 opacity')).toBeNull();
  });
});
