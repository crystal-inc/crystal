import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { TextInputs } from '@/features/editor/ui/properties/sections/TextInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet, getTestToken } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

const HEADING = {
  fontFamily: 'Inter',
  fontSize: '32',
  fontWeight: '700',
  lineHeight: '40',
  letterSpacing: '0',
};

function seed(doc: WorkspaceDoc) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const text = createTestNode('text');
  text.id = 'text';
  setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
  graph.addNode(text);
  addTestSet(doc.tokenStore, {
    id: 'type',
    name: 'Type',
    tokens: {
      'type.heading': {
        name: 'type.heading',
        type: 'typography',
        value: { type: 'typography', parts: HEADING },
      },
      'size.body': {
        name: 'size.body',
        type: 'fontSize',
        value: { type: 'fontSize', source: '14' },
      },
    },
  });
}

const renderText = () =>
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={['text']} component={TextInputs} />,
    {
      setup: seed,
    },
  );
type User = Awaited<ReturnType<typeof renderText>>['user'];

const styleSlot = () =>
  screen.getByRole('button', { name: 'Token binding: Text style' });

async function bindHeading(user: User) {
  await user.click(styleSlot());
  const picker = await screen.findByRole('dialog', { name: 'Token picker' });
  expect(
    within(picker).queryByRole('button', { name: 'size.body' }),
  ).toBeNull();
  await user.click(
    within(picker).getByRole('button', { name: 'type.heading' }),
  );
  await waitFor(() =>
    expect(styleSlot().getAttribute('value')).toBe('type.heading'),
  );
}

async function openCreateFromValue(user: User) {
  await user.click(styleSlot());
  const picker = await screen.findByRole('dialog', { name: 'Token picker' });
  await user.click(
    within(picker).getByRole('button', {
      name: 'Create token from this value',
    }),
  );
  const editor = await screen.findByRole('dialog', { name: 'New Token' });
  await waitFor(() =>
    expect(document.activeElement).toBe(within(editor).getByLabelText('Name')),
  );
  return editor;
}

describe('TextInputs — Typography style', () => {
  it('keeps glyph paint in Fill rather than exposing a second text color control', async () => {
    await renderText();
    expect(screen.queryByRole('button', { name: 'Text color' })).toBeNull();
    expect(
      screen.queryByRole('textbox', { name: 'Text color opacity' }),
    ).toBeNull();
  });

  it('the header Style slot binds a Typography Token; its fields show they come from it', async () => {
    const { user } = await renderText();
    expect(styleSlot().getAttribute('value')).toBe('unbound');
    // Unbound, the slot is the Token glyph alone.
    expect(styleSlot().querySelector('svg')).toBeTruthy();

    await bindHeading(user);

    expect(styleSlot().textContent).toContain('heading');
    const size = screen.getByRole('button', { name: 'Token binding: Size' });
    expect(size.getAttribute('value')).toBe('type.heading');
    expect(
      screen.getByRole('button', {
        name: 'Token binding: Size',
        description: 'From style type.heading',
      }),
    ).toBe(size);
    await waitFor(() =>
      expect(
        (screen.getByRole('textbox', { name: 'Size' }) as HTMLInputElement)
          .value,
      ).toBe('32'),
    );
    // A style part keeps showing its number; no per-field pill.
    expect(
      screen.queryByRole('button', { name: 'Change token for Size' }),
    ).toBeNull();
    expect(screen.queryAllByRole('button', { name: /to style$/ })).toEqual([]);
  });

  it('editing a field makes an override marked with a dot, and the dot resets it', async () => {
    const { user } = await renderText();
    await bindHeading(user);
    const lineHeight = screen.getByRole('textbox', {
      name: 'Line height',
    }) as HTMLInputElement;

    await user.click(lineHeight);
    await user.clear(lineHeight);
    await user.type(lineHeight, '48');
    await user.keyboard('{Enter}');

    const dot = await screen.findByRole('button', {
      name: 'Reset Line height to style',
    });
    await waitFor(() => expect(lineHeight.value).toBe('48'));
    expect(
      screen.getByRole('button', {
        name: 'Reset Line height to style',
        description: /re-applies the whole style/,
      }),
    ).toBe(dot);
    await user.click(dot);

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Reset Line height to style' }),
      ).toBeNull(),
    );
    await waitFor(() => expect(lineHeight.value).toBe('40'));
  });

  it('an edit to a style-driven field is one undo entry: one undo follows the style again', async () => {
    const { doc, user } = await renderText();
    await bindHeading(user);
    const lineHeight = screen.getByRole('textbox', {
      name: 'Line height',
    }) as HTMLInputElement;
    await waitFor(() => expect(lineHeight.value).toBe('40'));
    doc.undo.stopCapturing();
    const depth = doc.undo.undoStackLength;

    await user.click(lineHeight);
    await user.clear(lineHeight);
    await user.type(lineHeight, '48');
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Reset Line height to style' });
    await waitFor(() => expect(lineHeight.value).toBe('48'));
    expect(doc.undo.undoStackLength).toBe(depth + 1);

    act(() => doc.undo.undo());

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Reset Line height to style' }),
      ).toBeNull(),
    );
    await waitFor(() => expect(lineHeight.value).toBe('40'));
  });

  it("the style pill's ✕ detaches the whole style and keeps the values", async () => {
    const { doc, user } = await renderText();
    await bindHeading(user);

    await user.click(screen.getByRole('button', { name: 'Detach Text style' }));

    await waitFor(() =>
      expect(styleSlot().getAttribute('value')).toBe('unbound'),
    );
    const sources =
      doc.getPages()[0]!.sceneGraph.getNode('text')?.components.valueSources
        ?.sources ?? {};
    expect(
      Object.values(sources).some((entry) => entry.subField !== undefined),
    ).toBe(false);
    expect(
      (screen.getByRole('textbox', { name: 'Size' }) as HTMLInputElement).value,
    ).toBe('32');
  });

  it('+ Create token from this value makes a Typography Token from the text and binds it', async () => {
    const { doc, user } = await renderText();
    const editor = await openCreateFromValue(user);
    await user.keyboard('type.body');
    // The text's own line height is `auto`, which a Typography Token cannot
    // hold, so the prefilled style leaves it for the author.
    const lineHeight = within(editor).getByLabelText(
      'Line height',
    ) as HTMLInputElement;
    await user.click(lineHeight);
    await user.keyboard('24');
    await user.click(within(editor).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(styleSlot().getAttribute('value')).toBe('type.body'),
    );
    expect(getTestToken(doc.tokenStore, 'type', 'type.body')?.type).toBe(
      'typography',
    );
  });

  it('an `auto` line height leaves the required part for the author: Create writes nothing until it is filled', async () => {
    const { doc, user } = await renderText();
    const editor = await openCreateFromValue(user);
    await user.keyboard('type.auto');
    const lineHeight = within(editor).getByLabelText(
      'Line height',
    ) as HTMLInputElement;
    expect(lineHeight.value).toBe('');
    // The prefilled parts come from the text itself.
    expect(
      (within(editor).getByLabelText('Font size') as HTMLInputElement).value,
    ).toBe('16');

    const create = within(editor).getByRole('button', { name: 'Create' });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    await user.click(create);

    expect(screen.getByRole('dialog', { name: 'New Token' })).toBeTruthy();
    expect(getTestToken(doc.tokenStore, 'type', 'type.auto')).toBeUndefined();
    expect(styleSlot().getAttribute('value')).toBe('unbound');
  });
});
