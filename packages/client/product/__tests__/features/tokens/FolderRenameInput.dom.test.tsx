import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FolderRenameInput } from '@/features/tokens/shared/components/FolderRenameInput';

describe('FolderRenameInput', () => {
  afterEach(cleanup);

  it('awaits a failed commit and retains the edited draft for retry', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn(async () => false);
    render(
      <FolderRenameInput
        currentPath="brand"
        onCommit={onCommit}
        onCancel={() => undefined}
      />,
    );

    const input = screen.getByLabelText('New name');
    await user.clear(input);
    await user.type(input, 'tone{Enter}');

    expect(onCommit).toHaveBeenCalledWith('tone');
    expect(await screen.findByText('Could not rename group')).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe(
      'tone',
    );
  });

  it('names itself and its failure after the caller', async () => {
    const user = userEvent.setup();
    render(
      <FolderRenameInput
        currentPath=""
        label="New theme group name"
        failureMessage="Could not create the theme group"
        onCommit={async () => false}
        onCancel={() => {}}
      />,
    );
    const field = screen.getByLabelText('New theme group name');
    await user.type(field, 'Mode');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Could not create the theme group')).toBeTruthy();
  });

  it('keeps its name when a draft is refused, describing the reason', async () => {
    const user = userEvent.setup();
    render(
      <FolderRenameInput
        currentPath=""
        label="New theme group name"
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
    expect(screen.getByRole('textbox', { description: '“Mode” already exists' })).toBe(field);
  });
});
