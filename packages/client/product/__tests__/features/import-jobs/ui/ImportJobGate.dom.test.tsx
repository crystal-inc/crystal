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

it('shows the loading surface from the hold until the content is in, then opens the editor', async () => {
  const workspaceId = crypto.randomUUID();
  let finish!: () => void;
  act(() => {
    runImportJob(
      workspaceId,
      (_signal, hold) =>
        new Promise<void>((resolve) => {
          hold();
          finish = resolve;
        }),
    );
  });
  route(workspaceId);
  expect(screen.getByRole('status')).toBeTruthy();
  expect(screen.queryByText('Editor')).toBeNull();

  await act(async () => finish());
  expect(screen.getByText('Editor')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

it('leaves the editor its own open and connection states until the job holds the file', () => {
  const workspaceId = crypto.randomUUID();
  act(() => {
    // An open that never answers (offline) never holds the file.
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
    runImportJob(workspaceId, (_signal, hold) => {
      attempt += 1;
      hold();
      return attempt === 1
        ? Promise.reject(new Error('damaged'))
        : new Promise<void>(() => {});
    });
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
