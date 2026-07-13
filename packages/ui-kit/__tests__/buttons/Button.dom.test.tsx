import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '../../src/buttons/Button';

describe('<Button>', () => {
  afterEach(() => cleanup());

  it('renders its label as the accessible name and fires onClick', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Create</Button>);
    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('forwards aria-label so an icon button keeps an accessible name', () => {
    render(
      <Button variant="primary" aria-label="Run Sample" icon={<svg aria-hidden />}>
        Run
      </Button>,
    );
    // aria-label wins over the visible "Run" text.
    expect(screen.getByRole('button', { name: 'Run Sample' })).toBeTruthy();
  });

  it('does not fire onClick when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Load plugin…
      </Button>,
    );
    await user.click(screen.getByRole('button', { name: 'Load plugin…' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});
