import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';

/** Rendered beside the component under test: whether the agent catalog has reached React. */
export function AgentCatalogState() {
  const { isSuccess } = useAgentCatalog();
  return (
    <div role='note' aria-label='Agent catalog'>
      {isSuccess ? 'applied' : 'pending'}
    </div>
  );
}

/**
 * The agent catalog has been fetched and rendered. Waiting for the host's promise is not enough:
 * the query tells its readers in a later timer, so they can still show the pending state.
 */
export const agentCatalogApplied = () =>
  waitFor(() =>
    expect(
      screen.getByRole('note', { name: 'Agent catalog' }).textContent,
    ).toBe('applied'),
  );
