import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '../stores/workspace';

export function useWorkspace() {
  return useWorkspaceStore(
    useShallow((s) => ({
      workspace: s.workspace,
      activePageId: s.activePageId,
      pages: s.pages,
      loadWorkspace: s.loadWorkspace,
      createWorkspace: s.createWorkspace,
      closeWorkspace: s.closeWorkspace,
      addPage: s.addPage,
      removePage: s.removePage,
      renamePage: s.renamePage,
      switchPage: s.switchPage,
      save: s.save,
    })),
  );
}
