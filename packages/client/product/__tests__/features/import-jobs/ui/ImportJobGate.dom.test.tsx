import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import {
  importJob,
  runImportJob,
} from '@/features/import-jobs/core/importJobs';
import { ImportJobGate } from '@/features/import-jobs/ui/ImportJobGate';

afterEach(cleanup);

function route(workspaceId: string) {
  return render(
    <ImportJobGate
      workspaceId={workspaceId}
      importing={<p role='status'>Opening file</p>}
    >
      <main>Editor</main>
    </ImportJobGate>,
  );
}

it('shows the loading surface from the start of a holding import until the content is in, then opens the editor', async () => {
  const workspaceId = crypto.randomUUID();
  let finish!: () => void;
  act(() => {
    runImportJob(
      workspaceId,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      { holdsFile: true },
    );
  });
  route(workspaceId);
  expect(screen.getByRole('status')).toBeTruthy();
  expect(screen.queryByText('Editor')).toBeNull();

  await act(async () => finish());
  expect(screen.getByText('Editor')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

it('leaves the editor to an import that does not hold the file', () => {
  const workspaceId = crypto.randomUUID();
  act(() => {
    runImportJob(workspaceId, () => new Promise<void>(() => {}));
  });
  route(workspaceId);
  expect(screen.getByText('Editor')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

it('opens the editor on the file when the import fails, and holds it again on retry', async () => {
  const workspaceId = crypto.randomUUID();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  let attempt = 0;
  act(() => {
    runImportJob(
      workspaceId,
      () => {
        attempt += 1;
        return attempt === 1
          ? Promise.reject(new Error('open failed'))
          : new Promise<void>(() => {});
      },
      { holdsFile: true },
    );
  });
  route(workspaceId);
  await vi.waitFor(() => expect(screen.getByText('Editor')).toBeTruthy());

  const job = importJob(workspaceId);
  act(() => {
    if (job?.status === 'failed') job.retry();
  });
  expect(screen.queryByText('Editor')).toBeNull();
  expect(screen.getByText('Opening file')).toBeTruthy();
  errors.mockRestore();
});

it('is the editor for a file nothing is imported into', () => {
  route(crypto.randomUUID());
  expect(screen.getByText('Editor')).toBeTruthy();
});
