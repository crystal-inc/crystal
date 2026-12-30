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
      'size.md': {
        name: 'size.md',
        type: 'sizing',
        value: { type: 'sizing', source: '120' },
      },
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
      'size.lg': {
        name: 'size.lg',
        type: 'sizing',
        value: { type: 'sizing', source: '240' },
      },
    },
  });
  addTestSet(doc.tokenStore, {
    id: 'ref',
    name: 'Reference',
    tokens: {
      'size.hidden': {
        name: 'size.hidden',
        type: 'sizing',
        value: { type: 'sizing', source: '8' },
      },
    },
  });
  doc.tokenStore.setTokenSetStatus('ref', 'reference-only');
}

async function renderPicker(props: Partial<TokenPickerProps> = {}) {
  const onPick = vi.fn();
  const onDetach = vi.fn();
  const onClose = vi.fn();
  const anchorRect = new DOMRect(0, 0, 20, 20);
  const picker = (currentProps: Partial<TokenPickerProps>) => (
    <TokenPicker
      accepts={{
        kind: 'binding',
        target: { kind: 'transform', field: 'width' },
      }}
      anchorRect={anchorRect}
      currentPath={null}
      onPick={onPick}
      onDetach={onDetach}
      onClose={onClose}
      {...currentProps}
    />
  );
  const rendered = await renderWithDoc(picker(props), { setup: seed });
  return {
    ...rendered,
    onPick,
    onDetach,
    onClose,
    rerenderPicker: (next: Partial<TokenPickerProps>) =>
      rendered.rerender(picker({ ...props, ...next })),
  };
}

describe('<TokenPicker>', () => {
  it('focuses search, filters the compatible list, and reports the chosen value', async () => {
    const { user, onPick } = await renderPicker();
    expect(screen.getByRole('dialog', { name: 'Token picker' })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search tokens' }),
      ),
    );
    const core = screen.getByRole('group', { name: 'Core' });
    expect(
      within(core).getByRole('button', { name: 'size.md' }).textContent,
    ).toContain('120');
    const late = screen.getByRole('group', { name: 'Late' });
    expect(
      within(late).getByRole('button', { name: 'size.lg' }).textContent,
    ).toContain('240');
    expect(screen.queryByRole('button', { name: 'brand.primary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'type.heading' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'size.hidden' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Detach' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Create token from this value' }),
    ).toBeNull();
    await user.type(
      screen.getByRole('searchbox', { name: 'Search tokens' }),
      'LG',
    );
    expect(screen.getByRole('button', { name: 'size.lg' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'size.md' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'size.lg' }));
    expect(onPick).toHaveBeenCalledWith({ name: 'size.lg', type: 'sizing' });
  });

  it('starts at the first match when a search narrows a scrolled list', async () => {
    const { user } = await renderPicker();
    const list = () =>
      screen
        .getByRole('button', { name: 'size.lg' })
        .closest<HTMLElement>('.overflow-y-auto')!;
    list().scrollTop = 200;
    await user.type(
      screen.getByRole('searchbox', { name: 'Search tokens' }),
      'LG',
    );
    expect(list().scrollTop).toBe(0);
  });

  it('offers detach whether the bound token still exists or has been deleted', async () => {
    const { user, onDetach, rerenderPicker } = await renderPicker({
      currentPath: 'size.deleted',
    });
    expect(screen.getByRole('button', { name: 'Detach' })).toBeTruthy();
    for (const row of screen.getAllByRole('button')) {
      expect(row.getAttribute('aria-current')).toBeNull();
    }

    rerenderPicker({ currentPath: 'size.md' });
    expect(
      screen
        .getByRole('button', { name: 'size.md' })
        .getAttribute('aria-current'),
    ).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Detach' }));
    expect(onDetach).toHaveBeenCalledOnce();
  });

  it('offers to create a Token from the current value when the field has one', async () => {
    const onCreateFromValue = vi.fn();
    const { user } = await renderPicker({ onCreateFromValue });
    await user.click(
      screen.getByRole('button', { name: 'Create token from this value' }),
    );
    expect(onCreateFromValue).toHaveBeenCalledOnce();
  });

  it('lists only the style type in a composite picker', async () => {
    const { user, onClose } = await renderPicker({
      accepts: { kind: 'composite', property: 'text.typography' },
    });
    expect(screen.getByRole('button', { name: 'type.heading' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'size.md' })).toBeNull();

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search tokens' }),
      ),
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
