import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TestProgramPanel } from '@/features/editor/devtools/tabs/performance/components/TestProgramPanel';

describe('TestProgramPanel', () => {
  it('says so when no canvas is open', async () => {
    const user = userEvent.setup();
    render(<TestProgramPanel />);
    await user.click(
      screen.getByRole('button', { name: 'Attach test program to selection' }),
    );
    expect((await screen.findByRole('status')).textContent).toBe(
      'No canvas is open.',
    );
  });
});
