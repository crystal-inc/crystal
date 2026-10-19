import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  applyMarkToYFragment,
  setPlainTextOnYFragment,
  textFragmentToPmJson,
  textSchema,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { TextInputs } from '@/features/editor/ui/properties/sections/TextInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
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
        applyMarkToYFragment(text.components.text!.doc, 'color', '#ff0000ff', {
          range: { from: 5, to: 9 },
        });
      }
      graph.addNode(text);
    }
  };
}

/** Every text run's value for one mark, in document order. */
function runValues(doc: WorkspaceDoc, id: string, markName: string): unknown[] {
  const fragment = doc.getPages()[0]!.sceneGraph.getNode(id)!.components.text!
    .doc;
  const pm = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  const values: unknown[] = [];
  pm.descendants((node) => {
    if (!node.isText) return;
    values.push(
      node.marks.find((mark) => mark.type.name === markName)?.attrs.value,
    );
  });
  return values;
}

const render = (ids: string[], options?: { twoTone?: boolean }) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={ids} component={TextInputs} />,
    { setup: seed(options) },
  );

describe('TextInputs — text colour', () => {
  it('shows the colour unmarked text paints, and its opacity', async () => {
    await render(['a']);
    expect(
      screen.getByRole('button', { name: 'Text color' }).getAttribute('value'),
    ).toBe('#000000');
    expect(
      (screen.getByLabelText('Text color opacity') as HTMLInputElement).value,
    ).toBe('100');
  });

  it('a new colour lands on every run of every selected text as one undo entry', async () => {
    const { doc, user } = await render(['a', 'b'], { twoTone: true });
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;

    await user.click(screen.getByRole('button', { name: 'Text color' }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '3366CC{Enter}');

    await waitFor(() => {
      for (const id of ['a', 'b']) {
        expect(runValues(doc, id, 'color')).toEqual(
          runValues(doc, id, 'color').map(() => '#3366ccff'),
        );
      }
    });
    // One colour everywhere: the two runs are one run again.
    expect(runValues(doc, 'a', 'color')).toEqual(['#3366ccff']);
    expect(doc.undo.undoStackLength).toBe(depth + 1);

    act(() => doc.undo.undo());
    await waitFor(() =>
      expect(runValues(doc, 'a', 'color')).toEqual([undefined, '#ff0000ff']),
    );
  });

  it('a new opacity writes the colorOpacity mark on every run as one undo entry', async () => {
    const { doc, user } = await render(['a']);
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;

    const opacity = screen.getByLabelText('Text color opacity');
    await user.click(opacity);
    await user.clear(opacity);
    await user.type(opacity, '40{Enter}');

    await waitFor(() =>
      expect(runValues(doc, 'a', 'colorOpacity')).toEqual([0.4]),
    );
    // The colour itself is left as it was.
    expect(runValues(doc, 'a', 'color')).toEqual([undefined]);
    expect(doc.undo.undoStackLength).toBe(depth + 1);
  });

  it('runs of different colours show the Mixed colour', async () => {
    await render(['a'], { twoTone: true });
    expect(
      screen.getByRole('button', { name: 'Text color' }).getAttribute('value'),
    ).toBe('mixed');
    expect(screen.getByText('Mixed')).toBeTruthy();
    // Opacity still agrees, so it keeps its own value.
    expect(
      (screen.getByLabelText('Text color opacity') as HTMLInputElement).value,
    ).toBe('100');
  });
});
