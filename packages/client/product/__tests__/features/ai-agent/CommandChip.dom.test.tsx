import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommandChip } from '@/features/ai-agent/ui/CommandChip';

const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
});
afterEach(cleanup);

it('shows the command in a mono chip', () => {
  render(<CommandChip command='opencode acp --login' />);
  const text = screen.getByText('opencode acp --login');
  expect(text.parentElement?.className).toContain('font-mono');
});

it('copies the command and turns the copy icon into a check', async () => {
  render(<CommandChip command='opencode acp --login' />);
  const button = screen.getByRole('button', { name: 'Copy command' });
  expect(button.getAttribute('data-copied')).toBe('false');

  fireEvent.click(button);

  expect(writeText).toHaveBeenCalledWith('opencode acp --login');
  await vi.waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Copy command' })
        .getAttribute('data-copied'),
    ).toBe('true'),
  );
  expect(
    screen.getByRole('button', { name: 'Copy command' }).className,
  ).toContain('text-[var(--success)]');
});

it('shows a visible keyboard focus ring on the copy button', () => {
  render(<CommandChip command='opencode acp --login' />);
  const { className } = screen.getByRole('button', { name: 'Copy command' });
  expect(className).toContain('focus-visible:ring-2');
  expect(className).toContain(
    'focus-visible:ring-[var(--command-chip-focus)]/30',
  );
  expect(className).toContain('rounded-[4px]');
});

it('leaves the icon unchanged when the clipboard refuses', async () => {
  writeText.mockRejectedValueOnce(new Error('denied'));
  render(<CommandChip command='opencode acp --login' />);
  fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
  await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
  await Promise.resolve();
  expect(
    screen
      .getByRole('button', { name: 'Copy command' })
      .getAttribute('data-copied'),
  ).toBe('false');
});

it('does nothing when there is no clipboard', () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: undefined,
    configurable: true,
  });
  render(<CommandChip command='opencode acp --login' />);
  fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
  expect(
    screen
      .getByRole('button', { name: 'Copy command' })
      .getAttribute('data-copied'),
  ).toBe('false');
});
