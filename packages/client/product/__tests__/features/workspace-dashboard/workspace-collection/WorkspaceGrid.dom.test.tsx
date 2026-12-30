import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { WorkspaceGrid } from '@/features/workspace-dashboard/workspace-collection/WorkspaceGrid';

afterEach(cleanup);

const names = (count: number) =>
  Array.from({ length: count }, (_, index) => `File ${index}`);
const grid = (files: readonly string[]) => (
  <WorkspaceGrid aria-label='Files'>
    {files.map((name) => (
      <li key={name}>{name}</li>
    ))}
  </WorkspaceGrid>
);
const shown = () =>
  screen.getAllByRole('listitem').map((item) => item.textContent);

it('opens a long collection on its first files and draws the rest right after, in order', async () => {
  const view = render(grid(names(200)));
  expect(shown()).toEqual(names(60));
  await waitFor(() => expect(shown()).toEqual(names(200)));

  // A file that joins or leaves later is simply there or gone.
  view.rerender(grid(['New file', ...names(200)]));
  await waitFor(() => expect(shown()).toEqual(['New file', ...names(200)]));
  view.rerender(grid(names(3)));
  expect(shown()).toEqual(names(3));
});
