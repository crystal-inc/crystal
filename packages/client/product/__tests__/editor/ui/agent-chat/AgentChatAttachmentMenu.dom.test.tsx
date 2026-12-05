import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChatAttachmentMenu } from '@/features/editor/ui/agent-chat/AgentChatAttachmentMenu';

afterEach(cleanup);
it('offers files on all hosts and a project action only on supported hosts', async () => {
  const user = userEvent.setup();
  const files = vi.fn();
  const project = vi.fn();
  const { rerender } = render(
    <AgentChatAttachmentMenu onFiles={files} onProject={project} />,
  );
  await user.click(screen.getByRole('button', { name: 'Add' }));
  expect(files).not.toHaveBeenCalled();
  expect(
    screen
      .getByRole('menuitem', { name: 'Connect project' })
      .querySelector('svg'),
  ).not.toBeNull();
  expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  await user.click(screen.getByRole('menuitem', { name: 'Connect project' }));
  expect(project).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Add' }));
  await user.click(screen.getByRole('menuitem', { name: 'Add files' }));
  expect(files).toHaveBeenCalledOnce();

  rerender(<AgentChatAttachmentMenu onFiles={files} />);
  await user.click(screen.getByRole('button', { name: 'Add' }));
  expect(screen.getAllByRole('menuitem')).toHaveLength(1);
  expect(screen.getByRole('menuitem', { name: 'Add files' })).toBeTruthy();
});
