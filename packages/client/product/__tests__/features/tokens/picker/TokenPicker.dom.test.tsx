import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  TokenPicker,
  type TokenPickerProps,
} from '@/features/tokens/picker/components/TokenPicker';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';

afterEach(cleanup);

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'size.md': { name: 'size.md', type: 'sizing', value: { type: 'sizing', source: '120' } },
      'brand.primary': {
        name: 'brand.primary',
        type: 'color',
        value: { type: 'color', source: '#3366ff' },
      },
      'type.heading': {
        name: 'type.heading',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '32',
            fontWeight: '700',
            lineHeight: '40',
            letterSpacing: '0',
          },
        },
      },
    },
  });
  addTestSet(doc.tokenStore, {
    id: 'late',
    name: 'Late',
    tokens: {
      'size.lg': { name: 'size.lg', type: 'sizing', value: { type: 'sizing', source: '240' } },
    },
  });
  addTestSet(doc.tokenStore, {
    id: 'ref',
    name: 'Reference',
    tokens: {
      'size.hidden': { name: 'size.hidden', type: 'sizing', value: { type: 'sizing', source: '8' } },
    },
  });
  doc.tokenStore.setTokenSetStatus('ref', 'reference-only');
}

async function renderPicker(props: Partial<TokenPickerProps> = {}) {
  const onPick = vi.fn();
  const onDetach = vi.fn();
  const onClose = vi.fn();
  const rendered = await renderWithDoc(
    <TokenPicker
      accepts={{ kind: 'binding', target: { kind: 'transform', field: 'width' } }}
      anchorRect={new DOMRect(0, 0, 20, 20)}
      currentPath={null}
      onPick={onPick}
      onDetach={onDetach}
      onClose={onClose}
      {...props}
    />,
    { setup: seed },
  );
  return { ...rendered, onPick, onDetach, onClose };
}

describe('<TokenPicker>', () => {
  it('opens as a named dialog with the search focused', async () => {
    await renderPicker();
    expect(screen.getByRole('dialog', { name: 'Token picker' })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search tokens' }),
      ),
    );
  });

  it('lists compatible Tokens from participating Sets, grouped by Set, with a value preview', async () => {
    await renderPicker();
    const core = screen.getByRole('group', { name: 'Core' });
    expect(within(core).getByRole('button', { name: 'size.md' }).textContent).toContain('120');
    const late = screen.getByRole('group', { name: 'Late' });
    expect(within(late).getByRole('button', { name: 'size.lg' }).textContent).toContain('240');
    expect(screen.queryByRole('button', { name: 'brand.primary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'type.heading' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'size.hidden' })).toBeNull();
  });

  it('narrows the list as the search is typed', async () => {
    const { user } = await renderPicker();
    await user.type(screen.getByRole('searchbox', { name: 'Search tokens' }), 'LG');
    expect(screen.getByRole('button', { name: 'size.lg' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'size.md' })).toBeNull();
  });

  it('reports the Token that was picked', async () => {
    const { user, onPick } = await renderPicker();
    await user.click(screen.getByRole('button', { name: 'size.lg' }));
    expect(onPick).toHaveBeenCalledWith({ name: 'size.lg', type: 'sizing' });
  });

  it('offers Detach only when the Property is bound, and marks the current row', async () => {
    await renderPicker();
    expect(screen.queryByRole('button', { name: 'Detach' })).toBeNull();
    cleanup();

    const { user, onDetach } = await renderPicker({ currentPath: 'size.md' });
    expect(
      screen.getByRole('button', { name: 'size.md' }).getAttribute('aria-current'),
    ).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Detach' }));
    expect(onDetach).toHaveBeenCalledOnce();
  });

  it('still offers Detach for a binding whose Token is gone', async () => {
    await renderPicker({ currentPath: 'size.deleted' });
    expect(screen.getByRole('button', { name: 'Detach' })).toBeTruthy();
    for (const row of screen.getAllByRole('button')) {
      expect(row.getAttribute('aria-current')).toBeNull();
    }
  });

  it('offers to create a Token from the current value when the field has one', async () => {
    await renderPicker();
    expect(screen.queryByRole('button', { name: 'Create token from this value' })).toBeNull();
    cleanup();

    const onCreateFromValue = vi.fn();
    const { user } = await renderPicker({ onCreateFromValue });
    await user.click(screen.getByRole('button', { name: 'Create token from this value' }));
    expect(onCreateFromValue).toHaveBeenCalledOnce();
  });

  it('lists only the style type in a composite picker', async () => {
    await renderPicker({ accepts: { kind: 'composite', property: 'text.typography' } });
    expect(screen.getByRole('button', { name: 'type.heading' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'size.md' })).toBeNull();
  });

  it('closes on Escape', async () => {
    const { user, onClose } = await renderPicker();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search tokens' }),
      ),
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
