import { afterEach, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { CanvasToaster, Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { runWebImportJob } from '@/features/web-import/core/webImportJobs';
import { WebImportNotice } from '@/features/web-import/ui/WebImportNotice';
import { renderWithDoc } from '../../../_test-utils';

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
      <WebImportNotice />
    </>,
  );
  let attempt = 0;
  let succeed!: () => void;
  act(() =>
    runWebImportJob(doc.id, 'example.com', () => {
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
  await user.click(screen.getByRole('button', { name: 'Retry import' }));
  // The loading screen shows the import running; no toast does.
  await waitFor(() => expect(screen.queryByText('Import failed')).toBeNull());
  expect(screen.queryByText('Importing website…')).toBeNull();

  await act(async () => succeed());
  expect(screen.queryByText('Import failed')).toBeNull();
});
