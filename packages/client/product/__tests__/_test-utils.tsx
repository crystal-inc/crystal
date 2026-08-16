/**
 * Shared test harness for product DOM tests.
 *
 * `renderWithDoc(ui)` opens an in-memory `WorkspaceDoc`, wraps `ui` in
 * `WorkspaceDocProvider`, and returns the standard RTL handles plus a
 * pre-configured `userEvent` instance and the underlying `doc` so tests
 * can read/write the variable store directly when asserting persistence.
 *
 * Tests should query through accessible roles/labels — never `getByTestId`,
 * which is reserved for elements with no semantic alternative.
 */

import { type ReactElement, type ReactNode } from 'react';
import { render, type RenderOptions } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';

interface RenderWithDocResult {
  doc: WorkspaceDoc;
  user: ReturnType<typeof userEvent.setup>;
  rerender: ReturnType<typeof render>['rerender'];
  unmount: ReturnType<typeof render>['unmount'];
  container: HTMLElement;
}

interface RenderWithDocOptions extends Omit<RenderOptions, 'wrapper'> {
  /** Hook to mutate the doc before the UI renders (seed sets, modes, …). */
  setup?: (doc: WorkspaceDoc) => void | Promise<void>;
  /**
   * Options for this render's `userEvent` instance.
   *
   * Reach for `{ delay: null }` in a TYPING-HEAVY suite: `userEvent` awaits a
   * macrotask between keystrokes by default, which a test filling a dozen
   * fields pays for once per character. Dropping the wait keeps the full key
   * sequence — the reason we use `userEvent` at all — and only stops the test
   * yielding between them, which is what pushes such a file past the dom
   * project's 5s default under parallel load.
   */
  userEventOptions?: Parameters<typeof userEvent.setup>[0];
}

export async function renderWithDoc(ui: ReactElement, options?: RenderWithDocOptions): Promise<RenderWithDocResult> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `test-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  if (options?.setup) await options.setup(doc);
  const workspace = new AbortController();
  const surface = createWorkspaceSurface(doc, presenceProvider, workspace.signal);

  const Wrapper = ({ children }: { children: ReactNode }) => {
    useMountEffect(() => () => workspace.abort());
    return (
      <WorkspaceDocProvider value={doc}>
        <WorkspaceSurfaceProvider value={surface}>{children}</WorkspaceSurfaceProvider>
      </WorkspaceDocProvider>
    );
  };

  const renderOptions: RenderWithDocOptions = { ...options };
  delete renderOptions.setup;
  delete renderOptions.userEventOptions;
  const utils = render(ui, { wrapper: Wrapper, ...renderOptions });
  const user = userEvent.setup(options?.userEventOptions);

  return { doc, user, ...utils };
}
