import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { bindingTargetKey } from '@repo/engine/tokens';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { TextInputs } from '@/features/editor/ui/properties/sections/TextInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

function seed(doc: WorkspaceDoc) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const text = createTestNode('text');
  text.id = 'text';
  graph.addNode(text);
  addTestSet(doc.tokenStore, {
    id: 'type',
    name: 'Type',
    tokens: {
      'font.body': {
        name: 'font.body',
        type: 'fontFamily',
        value: { type: 'fontFamily', source: 'Inter' },
      },
      'space.line': {
        name: 'space.line',
        type: 'dimension',
        value: { type: 'dimension', source: '32' },
      },
    },
  });
}

const renderText = () =>
  renderWithDoc(<PropertyPanelSelectionHarness ids={['text']} component={TextInputs} />, {
    setup: seed,
  });

const entry = (doc: WorkspaceDoc, field: 'fontFamily' | 'lineHeight') =>
  doc.getPages()[0]!.sceneGraph.getNode('text')?.components.valueSources?.sources[
    bindingTargetKey({ kind: 'text', field })
  ];

async function pick(user: Awaited<ReturnType<typeof renderText>>['user'], path: string) {
  const picker = await screen.findByRole('dialog', { name: 'Token picker' });
  await user.click(within(picker).getByRole('button', { name: path }));
}

describe('TextInputs — Token slots', () => {
  it('Font family binds from its always-visible trailing slot', async () => {
    const { doc, user } = await renderText();
    const slot = screen.getByRole('button', { name: 'Token binding: Font family' });
    expect(slot.getAttribute('value')).toBe('unbound');

    await user.click(slot);
    await pick(user, 'font.body');

    await waitFor(() => expect(entry(doc, 'fontFamily')).toMatchObject({ source: '{font.body}' }));
    expect(
      screen.getByRole('button', { name: 'Token binding: Font family' }).getAttribute('value'),
    ).toBe('font.body');
  });

  it('a select\'s slot is reachable by Tab and opens the picker from the keyboard', async () => {
    const { user } = await renderText();
    const slot = screen.getByRole('button', { name: 'Token binding: Font family' });

    for (let i = 0; i < 40 && document.activeElement !== slot; i++) await user.tab();
    expect(document.activeElement).toBe(slot);

    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Token picker' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull());

    slot.focus();
    await user.keyboard(' ');
    expect(await screen.findByRole('dialog', { name: 'Token picker' })).toBeTruthy();
  });

  it('a text field\'s label slot leaves the keyboard to its field', async () => {
    await renderText();
    expect(screen.getByRole('button', { name: 'Token binding: Line height' }).tabIndex).toBe(-1);
  });

  it('the Line height label is its slot; a bound line height shows a pill that detaches', async () => {
    const { doc, user } = await renderText();
    const slot = screen.getByRole('button', { name: 'Token binding: Line height' });
    expect(slot.textContent).toContain('Line');

    await user.click(slot);
    await pick(user, 'space.line');
    await waitFor(() => expect(entry(doc, 'lineHeight')).toMatchObject({ source: '{space.line}' }));
    expect(
      screen.getByRole('button', { name: 'Change token for Line height' }).getAttribute('title'),
    ).toBe('space.line');

    await user.click(screen.getByRole('button', { name: 'Detach token from Line height' }));
    await waitFor(() => expect(entry(doc, 'lineHeight')).toBeUndefined());
  });

  it('Decoration and Case bind from their row labels', async () => {
    const { user } = await renderText();
    await user.click(screen.getByRole('button', { name: 'Show advanced text options' }));
    expect(
      screen.getByRole('button', { name: 'Token binding: Text decoration' }).textContent,
    ).toContain('Decoration');
    expect(screen.getByRole('button', { name: 'Token binding: Text case' }).textContent).toContain(
      'Case',
    );
  });

  it('leaves no binding control collapsed to zero width', async () => {
    const { user } = await renderText();
    await user.click(screen.getByRole('button', { name: 'Show advanced text options' }));
    for (const control of document.querySelectorAll('button[value="unbound"]')) {
      expect(control.className).not.toContain('w-0');
    }
  });
});
