import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FolderRenameInput } from '@/features/tokens/shared/components/FolderRenameInput';

describe('FolderRenameInput', () => {
  afterEach(cleanup);

  it.each(['refused', 'rejected'] as const)(
    'announces a %s commit while retaining the focused draft for retry',
    async (outcome) => {
      const user = userEvent.setup();
      const committedNames: string[] = [];
      const onCommit = async (name: string) => {
        committedNames.push(name);
        if (committedNames.length > 1) return true;
        if (outcome === 'rejected')
          throw new Error('Raw persistence diagnostic');
        return false;
      };
      render(
        <FolderRenameInput
          currentPath='brand'
          onCommit={onCommit}
          onCancel={() => undefined}
        />,
      );

      const input = screen.getByLabelText<HTMLInputElement>('New name');
      await user.clear(input);
      await user.type(input, 'tone{Enter}');

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe('Could not rename group');
      expect(alert.getAttribute('aria-live')).toBe('assertive');
      expect(committedNames).toEqual(['tone']);
      expect(document.activeElement).toBe(input);
      expect(
        screen.getByRole('textbox', {
          name: 'New name',
          description: 'Could not rename group',
        }),
      ).toBe(input);
      expect(screen.queryByText('Raw persistence diagnostic')).toBeNull();
      expect(input.value).toBe('tone');

      await user.keyboard('{Enter}');
      await waitFor(() => expect(committedNames).toEqual(['tone', 'tone']));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    },
  );

  it('names itself and its failure after the caller', async () => {
    const user = userEvent.setup();
    render(
      <FolderRenameInput
        currentPath=''
        label='New theme group name'
        failureMessage='Could not create the theme group'
        onCommit={async () => false}
        onCancel={() => {}}
      />,
    );
    const field = screen.getByLabelText('New theme group name');
    await user.type(field, 'Mode');
    await user.keyboard('{Enter}');
    expect(
      await screen.findByText('Could not create the theme group'),
    ).toBeTruthy();
  });

  it('keeps its name when a draft is refused, describing the reason', async () => {
    const user = userEvent.setup();
    render(
      <FolderRenameInput
        currentPath=''
        label='New theme group name'
        parse={() => ({ ok: false, error: '“Mode” already exists' })}
        onCommit={async () => true}
        onCancel={() => {}}
      />,
    );
    await user.type(screen.getByLabelText('New theme group name'), 'Mode');
    await user.keyboard('{Enter}');
    await screen.findByText('“Mode” already exists');
    const field = screen.getByLabelText('New theme group name');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen
        .getByText('“Mode” already exists')
        .closest('[aria-live]')
        ?.getAttribute('aria-live'),
    ).toBe('off');
    expect(
      screen.getByRole('textbox', { description: '“Mode” already exists' }),
    ).toBe(field);
  });
});
