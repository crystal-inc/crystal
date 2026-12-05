import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';

interface ImportCrystalButtonProps {
  /** The page's import flow, shared with its `.crystal` drop zone. */
  readonly importer: NewFileImporter;
  readonly disabled?: boolean;
}

export function ImportCrystalButton({
  importer,
  disabled = false,
}: ImportCrystalButtonProps) {
  return (
    <Button
      icon={<FileUp aria-hidden='true' size={15} />}
      onClick={() => {
        importer.pick();
      }}
      disabled={disabled}
    >
      Import .crystal
    </Button>
  );
}
