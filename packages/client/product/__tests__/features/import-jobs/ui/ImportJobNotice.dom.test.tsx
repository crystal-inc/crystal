import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { CanvasToaster, Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts, notify } from '@repo/ui-kit/feedback/notify';
import { runImportJob } from '@/features/import-jobs/core/importJobs';
import { ImportJobNotice } from '@/features/import-jobs/ui/ImportJobNotice';
import { renderWithDoc } from '../../../_test-utils';

vi.mock('@repo/ui-kit/feedback/notify', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/ui-kit/feedback/notify')>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

afterEach(() => {
  clearAllToasts();
  cleanup();
});

const placeOf = (text: string) =>
  screen
    .getByText(text)
    .closest('[data-sonner-toaster]')
    ?.getAttribute('data-y-position');

it('says nothing while the import runs, offers a retry on the canvas when it fails', async () => {
  const { doc, user } = await renderWithDoc(
    <>
      <Toaster />
      <div style={{ position: 'relative' }}>
        <CanvasToaster />
      </div>
      <ImportJobNotice />
    </>,
  );
  let attempt = 0;
  let succeed!: () => void;
  act(() =>
    runImportJob(doc.id, () => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error('Page did not respond'))
        : new Promise<void>((resolve) => {
            succeed = resolve;
          });
    }),
  );

  await screen.findByText('Import failed');
  expect(placeOf('Import failed')).toBe('top');
  expect(vi.mocked(notify).mock.calls.at(-1)?.[1]).toMatchObject({
    durationMs: 10_000,
    dismissible: true,
  });
  expect(
    screen.getByRole('button', { name: 'Dismiss notification' }),
  ).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Retry import' }));
  // The frame's skeleton shows the import running; no toast does.
  await waitFor(() => expect(screen.queryByText('Import failed')).toBeNull());
  expect(screen.queryByText('Importing website…')).toBeNull();

  await act(async () => succeed());
  expect(screen.queryByText('Import failed')).toBeNull();
});

it("shows a failure once, not again when another file's job changes", async () => {
  const { doc } = await renderWithDoc(
    <>
      <Toaster />
      <ImportJobNotice />
    </>,
  );
  act(() =>
    runImportJob(doc.id, () =>
      Promise.reject(new Error('Page did not respond')),
    ),
  );
  await screen.findByText('Import failed');
  vi.mocked(notify).mockClear();
  act(() => runImportJob(crypto.randomUUID(), () => new Promise(() => {})));
  expect(notify).not.toHaveBeenCalled();
});
