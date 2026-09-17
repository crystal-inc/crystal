import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { useWorkSpaceValue } from '@/features/editor/templates/primary/WorkSpaceContext';

function Harness() {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
  });
  return (
    <>
      <output aria-label='Panel open'>{String(value.open)}</output>
      <output aria-label='Workspace view'>{value.view.kind}</output>
      <button onClick={value.showDesignAgent}>AI</button>
      <button onClick={value.showTokens}>Tokens</button>
      <button onClick={() => setOpen(false)}>Close</button>
    </>
  );
}

afterEach(cleanup);

describe('useWorkSpaceValue', () => {
  it('opens the document agent across panel switches and closing', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'AI' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    expect(screen.getByLabelText('Workspace view').textContent).toBe(
      'design-agent',
    );
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'AI' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    await user.click(screen.getByRole('button', { name: 'AI' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
  });

  it('toggles Tokens closed when it is already visible', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('false');
  });
});
