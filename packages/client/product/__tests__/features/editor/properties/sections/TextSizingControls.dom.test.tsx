import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_TEXT_LINES } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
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

describe('text sizing controls', () => {
  it('retains max lines while fixed sizing hides the conditional control', async () => {
    const rendered = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['text']} component={TextInputs} />,
      {
        setup: (doc) => {
          const graph = attachLiveTestScene(doc).sceneGraph;
          const text = createTestNode('text');
          text.id = 'text';
          graph.addNode(text);
          graph.updateComponent('text', 'text', {
            autoResize: 'auto-height',
            textTruncation: 'ending',
            maxLines: 2,
          });
        },
      },
    );
    const graph = rendered.doc.getPages()[0]!.sceneGraph;

    await rendered.user.click(
      screen.getByRole('button', { name: 'Show advanced text options' }),
    );
    expect(screen.getByRole('combobox', { name: 'Text resize' })).toBeTruthy();
    expect((screen.getByLabelText('Max lines') as HTMLInputElement).value).toBe(
      '2',
    );

    await rendered.user.click(
      screen.getByRole('combobox', { name: 'Text resize' }),
    );
    await rendered.user.click(
      screen.getByRole('option', { name: 'Fixed size' }),
    );

    await waitFor(() => {
      expect(graph.getNode('text')?.components.text?.autoResize).toBe('fixed');
      expect(screen.queryByLabelText('Max lines')).toBeNull();
    });
    expect(graph.getNode('text')?.components.text?.maxLines).toBe(2);

    await rendered.user.click(
      screen.getByRole('combobox', { name: 'Text resize' }),
    );
    await rendered.user.click(
      screen.getByRole('option', { name: 'Auto height' }),
    );

    await waitFor(() => {
      expect(graph.getNode('text')?.components.text?.autoResize).toBe(
        'auto-height',
      );
      expect(
        (screen.getByLabelText('Max lines') as HTMLInputElement).value,
      ).toBe('2');
    });

    await rendered.user.clear(screen.getByLabelText('Max lines'));
    await rendered.user.type(screen.getByLabelText('Max lines'), '12');
    await rendered.user.tab();
    await waitFor(() => {
      expect(graph.getNode('text')?.components.text?.maxLines).toBe(12);
    });

    await rendered.user.clear(screen.getByLabelText('Max lines'));
    await rendered.user.type(
      screen.getByLabelText('Max lines'),
      String(MAX_TEXT_LINES + 1),
    );
    await rendered.user.tab();
    await waitFor(() => {
      expect(graph.getNode('text')?.components.text?.maxLines).toBe(12);
    });

    await rendered.user.clear(screen.getByLabelText('Max lines'));
    await rendered.user.tab();
    await waitFor(() => {
      expect(graph.getNode('text')?.components.text?.maxLines).toBeNull();
      expect(
        (screen.getByLabelText('Max lines') as HTMLInputElement).placeholder,
      ).toBe('∞');
    });
  });
});
