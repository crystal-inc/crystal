import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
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

it('keeps severity defaults and supports a polite recovery notice', async () => {
  const user = userEvent.setup();
  let recovered = false;
  render(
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
});

it('renders a notice that is its own action as one button', async () => {
  const user = userEvent.setup();
  let opened = false;
  render(
    <InlineNotice
      appearance='tile'
      severity='info'
      live='off'
      onClick={() => {
        opened = true;
      }}
    >
      Set up your agents
    </InlineNotice>,
  );
  await user.click(screen.getByRole('button', { name: 'Set up your agents' }));
  expect(opened).toBe(true);
  expect(screen.queryByRole('status')).toBeNull();
});
