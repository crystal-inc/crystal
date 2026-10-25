import { useMountEffect } from '@repo/shared/react';
import { useAppThemeStore } from '@/shared/stores/theme';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { attachPageThumbnails } from '../page-thumbnails/pageThumbnails';

/** Keeps the open document's page pictures baked while its editor is mounted. */
export function usePageThumbnailBaking() {
  const doc = useWorkspaceDoc();
  useMountEffect(() =>
    attachPageThumbnails(doc, () => useAppThemeStore.getState().theme),
  );
}
