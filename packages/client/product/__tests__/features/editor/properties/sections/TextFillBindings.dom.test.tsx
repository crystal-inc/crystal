import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import {
  buildTextDocFragment,
  captureTextRange,
  readTextFillRuns,
} from '@repo/engine/nodes';
import { bindingTargetKey } from '@repo/engine/tokens';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { textFills } from '@test/_textFills';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { readTextScopeFills } from '@/features/editor/core/text/readTextScopeFills';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
});

function seed(doc: WorkspaceDoc, marked: boolean, bound: boolean) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const node = createTestNode('text', {
    fills: { fills: textFills(bound ? '#ff000080' : '#000000') },
    ...(bound
      ? {
          valueSources: {
            sources: { 'fill:text-fill:paint': { source: '{brand.alpha}' } },
          },
        }
      : {}),
  });
  node.id = 'text';
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'hello',
          marks: marked
            ? [{ type: 'fills', attrs: { value: textFills('#ff0000') } }]
            : [],
        },
      ],
    },
  ]);
  graph.addNode(node);
  addTestSet(doc.tokenStore, {
    id: 'brand',
    name: 'Brand',
    tokens: {
      'brand.green': {
        name: 'brand.green',
        type: 'color',
        value: { type: 'color', source: '#00ff00' },
      },
      'brand.alpha': {
        name: 'brand.alpha',
        type: 'color',
        value: { type: 'color', source: '#ff000080' },
      },
    },
  });
}

const renderFills = (marked = false, bound = false) =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={['text']} component={FillInputs} />,
    { setup: (doc) => seed(doc, marked, bound) },
  );

function effectiveFills(doc: WorkspaceDoc) {
  const node = doc.getPages()[0]!.sceneGraph.getNode('text')!;
  return readTextFillRuns(
    node.components.text!.doc,
    node.components.fills!.fills,
  );
}

describe('text Fill binding ownership', () => {
  it('includes inherited empty paragraphs when reading a whole text Fill scope', () => {
    const node = createTestNode('text');
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'red',
            marks: [{ type: 'fills', attrs: { value: textFills('#ff0000') } }],
          },
        ],
      },
      { runs: [] },
    ]);
    expect(readTextScopeFills(node, { kind: 'whole' })).toBe(MIXED);
  });

  it('binds the displayed whole-text fill when every character has an explicit Fill mark', async () => {
    const { doc, user } = await renderFills(true);
    await user.click(
      screen.getByRole('button', { name: 'Token binding: Fill 1 color' }),
    );
    const picker = await screen.findByRole('dialog', { name: 'Color picker' });
    await user.click(
      within(picker).getByRole('button', { name: 'brand.green' }),
    );
    await waitFor(() =>
      expect(
        effectiveFills(doc).every(
          (run) =>
            run.fills[0]?.paint.type === 'solid' &&
            run.fills[0].paint.color.g === 1,
        ),
      ).toBe(true),
    );
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Fill 1 color' })
        .getAttribute('value'),
    ).toBe('brand.green');
  });

  it('shows a persisted ranged Token when the same range is selected again', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['text']} component={FillInputs} />,
      {
        setup: (doc) => {
          seed(doc, true, false);
          const graph = doc.getPages()[0]!.sceneGraph;
          const node = graph.getNode('text')!;
          const range = {
            ...captureTextRange(node.components.text!.doc, { from: 1, to: 6 }),
            id: 'persisted-range',
          };
          graph.updateComponent('text', 'valueSources', {
            sources: {
              [bindingTargetKey({
                kind: 'fill',
                fillKey: 'text-fill',
                field: 'paint',
                range,
              })]: { source: '{brand.green}' },
            },
          });
        },
      },
    );
    act(() =>
      useEditingStore.setState({
        nodeId: 'text',
        selectionStart: 1,
        selectionEnd: 6,
      }),
    );
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Fill 1 color' })
        .getAttribute('value'),
    ).toBe('brand.green');
    await user.click(
      screen.getByRole('button', { name: 'Detach token from Fill 1 color' }),
    );
    await waitFor(() =>
      expect(
        Object.values(
          doc.getPages()[0]!.sceneGraph.getNode('text')!.components.valueSources
            ?.sources ?? {},
        ),
      ).toEqual([]),
    );
  });

  it('retains an alpha color Token when the independent Fill opacity is edited', async () => {
    const { doc, user } = await renderFills(false, true);
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Fill 1 color' })
        .getAttribute('value'),
    ).toBe('brand.alpha');
    const opacity = screen.getByLabelText('Fill 1 opacity');
    await user.clear(opacity);
    await user.type(opacity, '25{Enter}');
    await waitFor(() =>
      expect(effectiveFills(doc)[0]!.fills[0]!.opacity).not.toBe(1),
    );
    const fill = effectiveFills(doc)[0]!.fills[0]!;
    expect(fill.paint).toEqual(textFills('#ff000080')[0]!.paint);
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('text')!.components.valueSources
        ?.sources['fill:text-fill:paint'],
    ).toMatchObject({ source: '{brand.alpha}' });
  });
});
