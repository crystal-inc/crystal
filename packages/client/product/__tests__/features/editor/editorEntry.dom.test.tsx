import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const observed = vi.hoisted(() => {
  // The host test setup may already have reached the product's web entry.
  vi.resetModules();
  return { loaded: false };
});
vi.mock('@/features/editor/templates/primary', () => {
  observed.loaded = true;
  return {
    PrimaryLayout: ({ workspaceId }: { workspaceId: string }) => (
      <p>{workspaceId}</p>
    ),
  };
});

afterEach(cleanup);

it('evaluates the web editor with the entry and renders a direct link synchronously', async () => {
  const { EditorLayoutProvider, PreparedEditor } =
    await import('@/features/editor/templates/editorEntry');
  expect(observed.loaded).toBe(true);
  render(
    <EditorLayoutProvider>
      <PreparedEditor workspaceId='linked' pending='still fetching' />
    </EditorLayoutProvider>,
  );
  expect(screen.getByText('linked')).toBeTruthy();
  expect(screen.queryByText('still fetching')).toBeNull();
});
