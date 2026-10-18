import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useCrystalImport } from '@/features/crystal-file';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceImportActions } from '../workspace-collection/WorkspaceImportActions';

/**
 * Imports into the signed-in account's personal Drafts; New file stays in the
 * dashboard title bar. Rendered in the page body, where an import's warnings and
 * recovery can wrap, not in the fixed-height toolbar row.
 */
export function DraftImportActions({ disabled }: { disabled: boolean }) {
  const { identity } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const location = { kind: 'draft' as const, userId: identity.userId };
  const openEditor = (workspaceId: string) =>
    navigate({ screen: 'editor', workspaceId });
  const crystalImport = useCrystalImport(location, openEditor);
  return (
    <div className='mb-6 flex flex-wrap items-center gap-2'>
      <WorkspaceImportActions
        location={location}
        disabled={disabled}
        crystalImport={crystalImport}
        onImported={openEditor}
      />
    </div>
  );
}
