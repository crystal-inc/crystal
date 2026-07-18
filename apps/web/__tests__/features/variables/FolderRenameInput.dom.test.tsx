import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FolderRenameInput } from '@/features/variables/shared/components/FolderRenameInput';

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
});
