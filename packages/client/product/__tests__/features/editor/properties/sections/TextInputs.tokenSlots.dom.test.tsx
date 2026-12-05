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
  renderWithDoc(
    <PropertyPanelSelectionHarness ids={['text']} component={TextInputs} />,
    {
      setup: seed,
    },
  );

const entry = (doc: WorkspaceDoc, field: 'fontFamily' | 'lineHeight') =>
  doc.getPages()[0]!.sceneGraph.getNode('text')?.components.valueSources
    ?.sources[bindingTargetKey({ kind: 'text', field })];

async function pick(
  user: Awaited<ReturnType<typeof renderText>>['user'],
  path: string,
) {
  const picker = await screen.findByRole('dialog', { name: 'Token picker' });
  await user.click(within(picker).getByRole('button', { name: path }));
}

describe('TextInputs — Token slots', () => {
  it('opens the compact Font family trigger by keyboard or pointer and binds its token', async () => {
    const { doc, user } = await renderText();
    const slot = screen.getByRole('button', {
      name: 'Token binding: Font family',
    });
    expect(slot.getAttribute('value')).toBe('unbound');
    expect(slot.className).toContain('opacity-0');

    for (let i = 0; i < 40 && document.activeElement !== slot; i++)
      await user.tab();
    expect(document.activeElement).toBe(slot);

    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('dialog', { name: 'Token picker' }),
    ).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );

    expect(entry(doc, 'fontFamily')).toBeUndefined();
    slot.focus();
    await user.keyboard(' ');
    expect(
      await screen.findByRole('dialog', { name: 'Token picker' }),
    ).toBeTruthy();

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );
    expect(entry(doc, 'fontFamily')).toBeUndefined();

    // Start the pointer path before the compact trigger is focused again.
    slot.blur();
    expect(document.activeElement).not.toBe(slot);
    expect(slot.getAttribute('value')).toBe('unbound');
    expect(slot.className).toContain('opacity-0');
    await user.click(slot);
    await pick(user, 'font.body');

    await waitFor(() =>
      expect(entry(doc, 'fontFamily')).toMatchObject({ source: '{font.body}' }),
    );
    const bound = screen.getByRole('button', {
      name: 'Token binding: Font family',
    });
    expect(bound.getAttribute('value')).toBe('font.body');
    // No pill stands in for a select's binding, so its trigger stays shown.
    expect(bound.className).not.toContain('opacity-0');
  });

  it('gives Line height a separate tab stop, binds through its picker and detaches its pill', async () => {
    const { doc, user } = await renderText();
    const trigger = screen.getByRole('button', {
      name: 'Token binding: Line height',
    });
    expect(trigger.tabIndex).toBe(0);
    expect(trigger.className).toContain('absolute');
    expect(screen.getByText('Line').closest('button')).toBeNull();
    await user.click(trigger);
    await pick(user, 'space.line');
    await waitFor(() =>
      expect(entry(doc, 'lineHeight')).toMatchObject({
        source: '{space.line}',
      }),
    );
    const pill = screen.getByRole('button', {
      name: 'Token binding: Line height',
    });
    expect(
      screen.getByRole('button', {
        name: 'Token binding: Line height',
        description: 'space.line',
      }),
    ).toBe(pill);
    expect(pill.getAttribute('value')).toBe('space.line');
    expect(pill.textContent).toBe('line');

    await user.click(
      screen.getByRole('button', { name: 'Detach token from Line height' }),
    );
    await waitFor(() => expect(entry(doc, 'lineHeight')).toBeUndefined());
  });

  it('Decoration and Case keep their row labels and bind from a trigger beside them', async () => {
    const { user } = await renderText();
    await user.click(
      screen.getByRole('button', { name: 'Show advanced text options' }),
    );
    for (const [label, field] of [
      ['Decoration', 'Text decoration'],
      ['Case', 'Text case'],
    ] as const) {
      const trigger = screen.getByRole('button', {
        name: `Token binding: ${field}`,
      });
      expect(trigger.textContent).not.toContain(label);
      expect(trigger.className).toContain('absolute');
      expect(trigger.parentElement?.textContent).toContain(label);
    }
    const unbound = document.querySelectorAll('button[value="unbound"]');
    expect(unbound.length).toBeGreaterThan(0);
    for (const control of unbound) {
      // A class token, not a substring: `min-w-0` lets a control shrink, `w-0`
      // collapses it.
      expect(control.classList.contains('w-0')).toBe(false);
    }
    await user.click(
      screen.getByRole('button', { name: 'Token binding: Text case' }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'Token picker' }),
    ).toBeTruthy();
  });
});
