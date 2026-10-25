import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LegacyLibraryClaim } from '@/features/local-library-migration/LegacyLibraryClaim';
afterEach(cleanup);
it('never assigns an unbound legacy identity to the first account automatically', () => {
  const confirm = vi.fn();
  render(
    <LegacyLibraryClaim
      accountName='ada@example.test'
      pending={false}
      onConfirm={confirm}
      onCancel={() => {}}
    />,
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: 'Import local files' }),
  ).toHaveProperty('disabled', true);
  fireEvent.click(
    screen.getByLabelText(
      'These older local files are mine and I want to copy them to this account.',
    ),
  );
  expect(
    screen.getByRole('button', { name: 'Import local files' }),
  ).toHaveProperty('disabled', true);
  fireEvent.click(
    screen.getByLabelText(
      'I closed other Crystal windows that can edit these files.',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Import local files' }));
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByText('ada@example.test')).toBeTruthy();
});
it('cancellation leaves the original source alone', () => {
  const cancel = vi.fn(),
    confirm = vi.fn();
  render(
    <LegacyLibraryClaim
      accountName='ada@example.test'
      pending={false}
      onConfirm={confirm}
      onCancel={cancel}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});
