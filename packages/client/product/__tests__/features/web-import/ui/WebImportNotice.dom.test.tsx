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

it('shows the import on the canvas, offers a retry when it fails, and goes away when done', async () => {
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
    runWebImportJob(doc.id, () => {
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
  await screen.findByText('Importing website…');
  expect(placeOf('Importing website…')).toBe('top');

  await act(async () => succeed());
  await waitFor(() =>
    expect(screen.queryByText('Importing website…')).toBeNull(),
  );
});
