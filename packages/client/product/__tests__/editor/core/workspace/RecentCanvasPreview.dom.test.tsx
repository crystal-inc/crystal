import { act, cleanup, screen } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { createNode } from '@repo/engine/nodes';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithProductData } from '@test/_test-utils';
import { RecentCanvasPreview } from '@/features/editor/ui/editor/components/RecentCanvasPreview';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useAppThemeStore } from '@/shared/stores/theme';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows transparent Recent PNGs on the default canvas background and reuses them across themes', async () => {
  const initialTheme = useAppThemeStore.getState().theme;
  const createObjectURL = vi.fn(() => 'blob:recent-alpha-preview');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  const queryClient = new QueryClient();
  const picture = new Blob([new Uint8Array([137, 80, 78, 71])], {
    type: 'image/png',
  });
  function Preview() {
    const doc = useWorkspaceDoc();
    return <RecentCanvasPreview pageId={doc.getPages()[0]!.id} format='png' />;
  }
  const { doc, unmount } = await renderWithProductData(<Preview />, {
    queryClient,
    setup(document) {
      const page = document.getPages()[0]!;
      page.sceneGraph.addNode(createNode('frame'));
      document.setPageCanvasBackground(page.id, {
        color: '#ff0000',
        pattern: 'plain',
      });
      queryClient.setQueryData(
        [
          'recent-canvas-preview',
          document.id,
          page.id,
          'png',
          'transparent',
          document.getRevision(),
        ],
        picture,
      );
    },
  });
  try {
    const preview = screen.getByRole('img', { name: 'Canvas preview' });
    const image = preview.querySelector('img');
    expect(image?.src).toBe('blob:recent-alpha-preview');
    for (const theme of ['light', 'dark', 'light'] as const) {
      act(() => useAppThemeStore.setState({ theme }));
      const background = document.createElement('div');
      background.style.backgroundColor = resolveWorkSurfaceColor(
        DEFAULT_WORK_SURFACE_COLOR,
        theme,
      );
      expect(preview.style.backgroundColor).toBe(
        background.style.backgroundColor,
      );
      expect(preview.style.backgroundImage).toMatch(/currentcolor/i);
      expect(preview.querySelector('img')).toBe(image);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
    }
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:recent-alpha-preview');
  } finally {
    unmount();
    queryClient.clear();
    doc.destroy();
    act(() => useAppThemeStore.setState({ theme: initialTheme }));
  }
});
