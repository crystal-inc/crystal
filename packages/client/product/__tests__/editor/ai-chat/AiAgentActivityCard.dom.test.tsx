import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiAgentActivityCard } from '@/features/editor/ai-chat/AiAgentActivityCard';
import { renderWithDoc } from '../../_test-utils';

afterEach(cleanup);

describe('AiAgentActivityCard', () => {
  it('shows one truncated progress line without changing navigation or targeted Stop', async () => {
    const user = userEvent.setup();
    const onOpenAgent = vi.fn();
    const onStopAgent = vi.fn();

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
        canStopAgent={() => true}
        onStopAgent={onStopAgent}
      />,
    );

    const detail = screen.getByText('Adding title cards');
    expect(detail.classList).toContain('truncate');
    expect(detail.classList).toContain('text-caption');
    expect(detail.classList).toContain('text-app-label-muted');
    expect(screen.getByText('Working')).toBeTruthy();

    await user.click(
      screen.getByRole('button', { name: 'Open Canvas child' }),
    );
    expect(onOpenAgent).toHaveBeenCalledWith('canvas-child');

    await user.click(
      screen.getByRole('button', { name: 'Stop Canvas child' }),
    );
    expect(onStopAgent).toHaveBeenCalledWith('canvas-child');
  });
});
