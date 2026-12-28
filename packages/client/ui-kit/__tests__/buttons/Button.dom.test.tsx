import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '../../src/buttons/Button';

describe('<Button>', () => {
  afterEach(() => cleanup());

  it('allows activation by label and ignores it once the icon action is disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Create</Button>);

    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(onClick).toHaveBeenCalledOnce();

    rerender(
      <Button
        variant='primary'
        aria-label='Run Sample'
        icon={<svg aria-hidden />}
        disabled
        onClick={onClick}
      >
        Run
      </Button>,
    );
    const action = screen.getByRole('button', { name: 'Run Sample' });
    expect(action).toHaveProperty('disabled', true);
    await user.click(action);
    expect(onClick).toHaveBeenCalledOnce();

    rerender(
      <Button onClick={onClick} disabled>
        Create
      </Button>,
    );
    const defaultAction = screen.getByRole('button', { name: 'Create' });
    expect(defaultAction).toHaveProperty('disabled', true);
    await user.click(defaultAction);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('says it is at work and takes no second press, unlike a button with nothing to do', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant='primary' busy onClick={onClick}>
        Saving…
      </Button>,
    );
    const saving = screen.getByRole('button', { name: 'Saving…' });
    expect(saving).toHaveProperty('disabled', true);
    expect(saving.getAttribute('aria-busy')).toBe('true');
    await user.click(saving);
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <Button variant='primary' disabled onClick={onClick}>
        Save
      </Button>,
    );
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toHaveProperty('disabled', true);
    expect(save.hasAttribute('aria-busy')).toBe(false);
  });
});
