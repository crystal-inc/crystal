/**
 * AI toolbar trigger + response panel. The user types a prompt and sends it;
 * `runAgent` (mocked at the @repo/ai boundary via the agent store) yields a
 * scripted AgentEvent sequence that the glass panel renders.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { AgentEvent } from '@repo/ai';
import { renderWithDoc } from '../../../_test-utils';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { AiChatInput, AgentResponsePanel } from '@/features/editor/ui/toolbar/tools';

function AgentHarness() {
  return (
    <>
      <AiChatInput />
      <AgentResponsePanel />
    </>
  );
}

async function* scriptedAgent(): AsyncGenerator<AgentEvent> {
  yield { type: 'planning', stages: [{ goal: 'Add a button' }] };
  yield { type: 'stage-start', index: 0, goal: 'Add a button' };
  yield { type: 'text', text: 'Creating a button.' };
  yield { type: 'applying', index: 0, opCount: 1 };
  yield { type: 'stage-complete', index: 0, goal: 'Add a button' };
  yield { type: 'done' };
}

beforeEach(() => {
  cleanup();
  useAiAgentStore.setState({ runAgentFn: null, status: 'idle', events: [], prompt: '', controller: null });
});

describe('AI toolbar', () => {
  it('sends a prompt to runAgent and renders the streamed events', async () => {
    const mockRunAgent = vi.fn(() => scriptedAgent());
    useAiAgentStore.getState().setRunAgent(mockRunAgent);

    const { user } = await renderWithDoc(<AgentHarness />);

    const input = screen.getByPlaceholderText('Co chcesz zmienić lub utworzyć?');
    await user.type(input, 'add a button');
    await user.keyboard('{Enter}');

    expect(mockRunAgent).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'add a button' }));

    // panel renders the plan stage + narration streamed from runAgent
    expect(await screen.findByText('Add a button')).toBeTruthy();
    expect(await screen.findByText('Creating a button.')).toBeTruthy();
  });

  it('disables the input when no AI handle is available', async () => {
    // runAgentFn stays null (reset in beforeEach)
    await renderWithDoc(<AgentHarness />);
    expect(screen.getByPlaceholderText('AI niedostępne')).toBeTruthy();
    expect((screen.getByTitle('Wyślij') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a Stop button while the agent is running', async () => {
    // A stream that yields planning then hangs (never resolves) keeps status 'running'.
    const hanging = async function* (): AsyncGenerator<AgentEvent> {
      yield { type: 'planning', stages: [{ goal: 'Working' }] };
      await new Promise(() => {}); // never resolves
    };
    useAiAgentStore.getState().setRunAgent(vi.fn(() => hanging()));

    const { user } = await renderWithDoc(<AgentHarness />);
    await user.type(screen.getByPlaceholderText('Co chcesz zmienić lub utworzyć?'), 'do work');
    await user.keyboard('{Enter}');

    expect(await screen.findByTitle('Stop')).toBeTruthy();
  });
});
