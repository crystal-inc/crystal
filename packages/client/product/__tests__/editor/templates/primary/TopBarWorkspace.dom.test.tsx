import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopBarWorkspace } from '@/features/editor/templates/primary/TopBarWorkspace';

const back = vi.fn();

vi.mock('@/features/editor/core/hooks', () => ({
  useWorkspaceNameAvailability: () => 'unavailable',
  useWorkspaceName: () => ({ name: 'Untitled', rename: vi.fn() }),
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    route: { screen: 'editor', workspaceId: 'workspace-1' },
    back,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TopBarWorkspace', () => {
  it('places shared back navigation before the workspace name', async () => {
    const user = userEvent.setup();

    render(<TopBarWorkspace panelCloseVisible />);

    const backButton = screen.getByRole('button', { name: 'Back' });
    const workspaceName = screen.getByRole('status');

    expect(
      backButton.compareDocumentPosition(workspaceName) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(backButton);

    expect(back).toHaveBeenCalledOnce();
  });
});
