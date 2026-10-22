import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalLibraryRecoveryView } from '@/features/local-library/LocalLibraryRecovery';
afterEach(cleanup);
it('requires an explicit verified copy selection and never replaces the original automatically', async () => {
  const restore = vi.fn(async () => {});
  const listCopies = vi.fn(async () => [
    {
      copyId: 'copy-verified',
      createdAtMs: 1740000000000,
      sequence: '9',
      schemaVersion: 3,
    },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LocalLibraryRecoveryView
        origin={{ kind: 'local', accountId: 'account', libraryId: 'original' }}
        recovery={{ listCopies, restoreCopy: vi.fn(), reveal: vi.fn() }}
        retry={() => {}}
        restore={restore}
      />
    </QueryClientProvider>,
  );
  const radio = await screen.findByRole('radio');
  const open = screen.getByRole('button', {
    name: 'Open selected recovery copy',
  });
  expect(open.hasAttribute('disabled')).toBe(true);
  expect(restore).not.toHaveBeenCalled();
  fireEvent.click(radio);
  expect(open.hasAttribute('disabled')).toBe(false);
  fireEvent.click(open);
  expect(restore).toHaveBeenCalledWith('copy-verified', expect.any(String));
  expect(screen.getByText(/original files have been kept/i)).not.toBeNull();
});
