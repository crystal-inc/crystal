import { FileUp } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';

interface ImportCrystalButtonProps {
  /** The page's import flow, shared with its `.crystal` drop zone. */
  readonly importer: NewFileImporter;
  readonly disabled?: boolean;
}

/** The import menu's row for a `.crystal` file. */
export function ImportCrystalButton({
  importer,
  disabled = false,
}: ImportCrystalButtonProps) {
  return (
    <MenuRow
      icon={<FileUp strokeWidth={1.5} />}
      onClick={() => {
        importer.pick();
      }}
      disabled={disabled}
    >
      Import .crystal
    </MenuRow>
  );
}
