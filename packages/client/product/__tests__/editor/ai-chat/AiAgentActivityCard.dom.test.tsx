import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiAgentActivityCard } from '@/features/editor/ai-chat/AiAgentActivityCard';
import { renderWithDoc } from '../../_test-utils';

afterEach(cleanup);

describe('AiAgentActivityCard', () => {
  it('shows one truncated progress line with navigation and no duplicate Stop', async () => {
    const user = userEvent.setup();
    const onOpenAgent = vi.fn();

    await renderWithDoc(
      <AiAgentActivityCard
        activity={{
          kind: 'agent-progress',
          agents: [
            {
              id: 'canvas-child',
              label: 'Canvas child',
              status: 'working',
              detail: 'Adding title cards',
            },
          ],
        }}
        onOpenAgent={onOpenAgent}
      />,
    );

    const detail = screen.getByText('Adding title cards');
    expect(detail.classList).toContain('truncate');
    expect(detail.classList).toContain('text-label');
    expect(detail.classList).toContain('text-app-label-muted');
    expect(screen.getByRole('img', { name: 'Working' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open Canvas child' }));
    expect(onOpenAgent).toHaveBeenCalledWith('canvas-child');

    expect(
      screen.queryByRole('button', { name: 'Stop Canvas child' }),
    ).toBeNull();
  });
});
