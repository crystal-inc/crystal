/**
 * A file a web page is imported into opens like any file: one loading surface
 * from the click until the file opens, its bar running through the import and
 * then the opening, and the file's own failure screen when the import fails.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkspaceDoc, type WorkspaceRef } from '@repo/workspace';
import { EditorLoadingSurface } from '@/features/editor/templates/primary/EditorLoadingSurface';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';
import {
  beginOpening,
  markOpening,
  OPENING_MILESTONES,
  resetOpeningProgressForTests,
} from '@/features/editor/core/opening/openingProgress';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { LocalWorkspaceRuntime } from '@/features/workspace-runtime/LocalWorkspaceRuntime';
import {
  runWorkspaceFill,
  WorkspaceFillError,
} from '@/features/workspace-runtime/workspaceFills';
import type {
  OpenedWorkspace,
  WorkspaceDocumentService,
} from '@/features/workspace-runtime/types';

const docs: WorkspaceDoc[] = [];
beforeEach(resetOpeningProgressForTests);
afterEach(async () => {
  cleanup();
  for (const doc of docs.splice(0)) await doc.destroy();
});

const PRELUDE = {
  kind: 'web-import',
  milestones: [
    { name: 'page-captured', defaultMs: 8000 },
    { name: 'page-converted', defaultMs: 1500 },
    { name: 'page-written', defaultMs: 2500 },
  ],
  note: 'Importing e2e.com…',
};

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function fileOf(workspaceId: string) {
  const reference: WorkspaceRef = {
    workspaceId,
    origin: { kind: 'local', accountId: 'reader', libraryId: 'library' },
  };
  const key = workspaceViewIdentity(workspaceId, reference).key;
  // Opens like the real service: the opening's own milestones, then the doc.
  let loaded = deferred();
  const service = {
    async open(): Promise<OpenedWorkspace> {
      beginOpening(key);
      markOpening(key, 'document');
      await loaded.promise;
      markOpening(key, 'document-loaded');
      const doc = await WorkspaceDoc.open({ workspaceId });
      docs.push(doc);
      return {
        doc,
        ref: reference,
        durability: 'browser',
        close: async () => {},
      } as unknown as OpenedWorkspace;
    },
  } as unknown as WorkspaceDocumentService;
  const view = render(
    <LocalWorkspaceRuntime
      reference={reference}
      service={service}
      fallback={
        <EditorLoadingSurface
          onBack={() => {}}
          workspaceId={workspaceId}
          reference={reference}
        />
      }
      failed={(error, retry) =>
        error instanceof WorkspaceFillError ? (
          <EditorFailureScreen
            title='Import failed'
            message={error.message}
            onBack={() => {}}
            action={{ label: 'Retry import', onClick: retry }}
          />
        ) : (
          <p>{error.message}</p>
        )
      }
    >
      <main>Editor</main>
    </LocalWorkspaceRuntime>,
  );
  return {
    key,
    view,
    finishLoading: () => loaded.resolve(),
    reloadable: () => (loaded = deferred()),
  };
}

/** Where the loading bar's fill stands, 0..1. */
function barAt(): number {
  const fill = document.querySelector<HTMLElement>('.origin-left')!;
  return Number(/scaleX\(([\d.]+)\)/.exec(fill.style.transform)![1]);
}

it('keeps one loading surface from the click until the file opens, its bar only moving forward', async () => {
  const workspaceId = crypto.randomUUID();
  const importing = deferred();
  const reference: WorkspaceRef = {
    workspaceId,
    origin: { kind: 'local', accountId: 'reader', libraryId: 'library' },
  };
  const key = workspaceViewIdentity(workspaceId, reference).key;
  beginOpening(key, { prelude: PRELUDE });
  runWorkspaceFill(workspaceId, () => importing.promise, String);
  const file = fileOf(workspaceId);

  const surface = screen.getByRole('status', { name: 'Importing e2e.com…' });
  expect(screen.getByText('Importing e2e.com…')).toBeTruthy();
  const positions = [barAt()];
  for (const milestone of ['page-captured', 'page-converted', 'page-written']) {
    act(() => markOpening(key, milestone));
    positions.push(barAt());
  }
  await act(async () => importing.resolve());
  // The file's own opening continues the same bar on the same surface.
  positions.push(barAt());
  expect(screen.getByRole('status', { name: 'Importing e2e.com…' })).toBe(
    surface,
  );
  await act(async () => file.finishLoading());
  await screen.findByText('Editor');
  for (const milestone of OPENING_MILESTONES.slice(2))
    act(() => markOpening(key, milestone));

  for (let i = 1; i < positions.length; i++)
    expect(positions[i]!).toBeGreaterThanOrEqual(positions[i - 1]!);
  expect(positions.at(-1)!).toBeGreaterThan(positions[0]!);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the file failure screen when the import fails, never the editor, and imports again on retry', async () => {
  const workspaceId = crypto.randomUUID();
  let attempt = 0;
  const second = deferred();
  runWorkspaceFill(
    workspaceId,
    () => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error('Page did not respond'))
        : second.promise;
    },
    () => "This website didn't respond.",
  );
  const file = fileOf(workspaceId);

  await screen.findByRole('heading', { name: 'Import failed' });
  expect(screen.getByText("This website didn't respond.")).toBeTruthy();
  expect(screen.queryByText('Editor')).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Retry import' }));
  expect(attempt).toBe(2);
  expect(screen.getByRole('status', { name: 'Opening file' })).toBeTruthy();
  expect(screen.queryByText('Editor')).toBeNull();

  file.finishLoading();
  await act(async () => second.resolve());
  await screen.findByText('Editor');
});
