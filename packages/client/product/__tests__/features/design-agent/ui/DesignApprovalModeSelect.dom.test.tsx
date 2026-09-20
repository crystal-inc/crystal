import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesignApprovalModeSelect } from '@/features/design-agent/ui/DesignApprovalModeSelect';
import { useDesignApprovalMode } from '@/features/design-agent/ui/designApprovalMode';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';

afterEach(() => {
  cleanup();
  useDesignApprovalMode.setState({ preferred: 'accept', runs: {} });
});

describe('composer approval mode', () => {
  it('shows the shield and mode beside attachments and lets the user select Full or Accept', async () => {
    const user = userEvent.setup();
    render(
      <AiChatInput
        id='prompt'
        value=''
        onValueChange={vi.fn()}
        onAddAttachments={vi.fn()}
        attachmentActions={<DesignApprovalModeSelect />}
      />,
    );
    const trigger = screen.getByRole('combobox', {
      name: 'Design approval mode',
    });
    const plus = screen.getByRole('button', { name: 'Add attachments' });
    expect(plus.parentElement?.contains(trigger)).toBe(true);
    expect(plus.parentElement?.querySelector('svg')).toBeTruthy();
    expect(trigger.textContent).toContain('Accept');
    await user.click(trigger);
    expect(
      screen
        .getByRole('listbox')
        .querySelector('[data-floating-container][data-tone="inverted"]'),
    ).not.toBeNull();
    await user.click(screen.getByRole('option', { name: 'Full' }));
    expect(useDesignApprovalMode.getState().preferred).toBe('full');
    expect(trigger.textContent).toContain('Full');
    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'Accept' }));
    expect(useDesignApprovalMode.getState().preferred).toBe('accept');
  });
  it('does not change modes when the current conversation is running', async () => {
    render(<DesignApprovalModeSelect disabled />);
    const trigger = screen.getByRole<HTMLButtonElement>('combobox', {
      name: 'Design approval mode',
    });
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    await userEvent.setup().click(trigger);
    expect(screen.queryByRole('option')).toBeNull();
  });
});
