import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { InlineNotice } from '../../src/feedback/InlineNotice';

afterEach(cleanup);

it('describes a field error without announcing a second live message', () => {
  render(
    <>
      <label>
        Name
        <input aria-invalid='true' aria-describedby='name-error' />
      </label>
      <InlineNotice
        id='name-error'
        severity='error'
        live='off'
        appearance='plain'
      >
        Name already exists
      </InlineNotice>
    </>,
  );
  const field = screen.getByRole('textbox', {
    name: 'Name',
    description: 'Name already exists',
  });
  expect(field.getAttribute('aria-invalid')).toBe('true');
  const notice = screen
    .getByText('Name already exists')
    .closest('#name-error')!;
  expect(notice.getAttribute('aria-live')).toBe('off');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
  expect(notice.className).not.toMatch(/\bborder\b|\bpx-3\b|\bpy-2.5\b/);
  expect(notice.querySelector('svg')).toBeNull();
});

it('runs a polite notice’s recovery action and a standalone actionable notice', async () => {
  const user = userEvent.setup();
  let recovered = false;
  const { rerender } = render(
    <InlineNotice
      severity='error'
      live='polite'
      action={{
        label: 'Try again',
        onClick: () => {
          recovered = true;
        },
      }}
    >
      Could not save
    </InlineNotice>,
  );
  expect(screen.getByRole('status').textContent).toContain('Could not save');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(recovered).toBe(true);

  let opened = false;
  rerender(
    <InlineNotice
      severity='info'
      live='off'
      onClick={() => {
        opened = true;
      }}
    >
      Set up your agents
    </InlineNotice>,
  );
  const notice = screen.getByRole('button', { name: 'Set up your agents' });
  expect(screen.getAllByRole('button')).toEqual([notice]);
  await user.click(notice);
  expect(opened).toBe(true);
  expect(screen.queryByRole('status')).toBeNull();
});

it('shows a disabled action as disabled and does not run it', async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  render(
    <InlineNotice
      severity='warning'
      action={{ label: 'Reconnecting…', onClick, disabled: true }}
    >
      You’ve been signed out
    </InlineNotice>,
  );
  const action = screen.getByRole('button', { name: 'Reconnecting…' });
  expect(action.getAttribute('aria-disabled')).toBe('true');
  expect((action as HTMLButtonElement).disabled).toBe(true);
  await user.click(action);
  expect(onClick).not.toHaveBeenCalled();
});
