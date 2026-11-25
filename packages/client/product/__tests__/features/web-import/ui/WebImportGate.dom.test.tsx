import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { EditorLoadingSurface } from '@/features/editor/templates/primary/EditorLoadingSurface';
import {
  runWebImportJob,
  webImportJob,
} from '@/features/web-import/core/webImportJobs';
import { WebImportGate } from '@/features/web-import/ui/WebImportGate';

afterEach(cleanup);

function route(workspaceId: string) {
  return render(
    <WebImportGate
      workspaceId={workspaceId}
      importing={(host) => (
        <EditorLoadingSurface
          onBack={() => {}}
          workspaceId={workspaceId}
          note={`Importing ${host}…`}
        />
      )}
    >
      <main>Editor</main>
    </WebImportGate>,
  );
}

it('shows the loading screen, saying what is imported, and opens the editor once the page is in', async () => {
  const workspaceId = crypto.randomUUID();
  let finish!: () => void;
  act(() =>
    runWebImportJob(
      workspaceId,
      'e2e.com',
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    ),
  );
  route(workspaceId);

  expect(
    screen.getByRole('status', { name: 'Importing e2e.com…' }),
  ).toBeTruthy();
  expect(screen.getByText('Importing e2e.com…')).toBeTruthy();
  expect(screen.queryByText('Editor')).toBeNull();

  await act(async () => finish());
  expect(screen.getByText('Editor')).toBeTruthy();
  expect(screen.queryByText('Importing e2e.com…')).toBeNull();
});

it('opens the editor on the empty file when the import fails, and loads again on retry', async () => {
  const workspaceId = crypto.randomUUID();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  let attempt = 0;
  act(() =>
    runWebImportJob(workspaceId, 'e2e.com', () => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error('Page did not respond'))
        : new Promise<void>(() => {});
    }),
  );
  route(workspaceId);
  await vi.waitFor(() => expect(screen.getByText('Editor')).toBeTruthy());

  const job = webImportJob(workspaceId);
  act(() => {
    if (job?.status === 'failed') job.retry();
  });
  expect(screen.queryByText('Editor')).toBeNull();
  expect(screen.getByText('Importing e2e.com…')).toBeTruthy();
  errors.mockRestore();
});

it('is the editor for a file nothing is imported into', () => {
  route(crypto.randomUUID());
  expect(screen.getByText('Editor')).toBeTruthy();
});
