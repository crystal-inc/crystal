import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  EditorLayoutProvider,
  PreparedEditor,
} from '@/features/editor/templates/editorEntry.tauri';

const observed = vi.hoisted(() => ({ loaded: false, fallback: vi.fn() }));
vi.mock('@/features/editor/templates/primary', () => {
  observed.loaded = true;
  return {
    PrimaryLayout: ({ workspaceId }: { workspaceId: string }) => (
      <p>{workspaceId}</p>
    ),
  };
});

afterEach(cleanup);

it('loads the editor while acquiring the document and never mounts a second preview once ready', async () => {
  function Preview() {
    observed.fallback();
    return <p>waiting</p>;
  }
  const route = render(
    <EditorLayoutProvider>acquiring document</EditorLayoutProvider>,
  );
  await waitFor(() => expect(observed.loaded).toBe(true));
  expect(screen.getByText('acquiring document')).toBeTruthy();
  route.rerender(
    <EditorLayoutProvider>
      <PreparedEditor pending={<Preview />} workspaceId='ordinary' />
    </EditorLayoutProvider>,
  );
  expect(screen.getByText('ordinary')).toBeTruthy();
  expect(observed.fallback).not.toHaveBeenCalled();
});
