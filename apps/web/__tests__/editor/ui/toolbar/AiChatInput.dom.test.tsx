/**
 * AiChatInput arrangement: English placeholder, plus-button only when expanded,
 * focus/blur reported to the parent. The send pipeline lives in
 * AgentToolbar.dom.test.tsx — here we only assert structure + focus wiring.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { AiChatInput } from '@/features/editor/ui/toolbar/tools';

beforeEach(() => {
  cleanup();
  useAiAgentStore.setState({ runAgentFn: vi.fn(), status: 'idle', events: [], prompt: '', controller: null });
});

describe('AiChatInput arrangement', () => {
  it('shows the English placeholder', async () => {
    await renderWithDoc(<AiChatInput expanded={false} />);
    expect(screen.getByPlaceholderText('Ask for anything')).toBeTruthy();
  });

  it('hides the plus button when collapsed, shows it when expanded', async () => {
    const { rerender } = await renderWithDoc(<AiChatInput expanded={false} />);
    expect(screen.queryByTitle('Dodaj')).toBeNull();

    rerender(<AiChatInput expanded />);
    expect(screen.getByTitle('Dodaj')).toBeTruthy();
  });

  it('reports focus and blur to the parent', async () => {
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    const { user } = await renderWithDoc(
      <AiChatInput expanded={false} onFocus={onFocus} onBlur={onBlur} />,
    );
    const input = screen.getByPlaceholderText('Ask for anything');
    await user.click(input);
    expect(onFocus).toHaveBeenCalled();
    await user.tab();
    expect(onBlur).toHaveBeenCalled();
  });
});
