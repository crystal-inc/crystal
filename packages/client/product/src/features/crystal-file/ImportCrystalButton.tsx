import { CommittedWorkspaceRecovery } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import { type CrystalImporter } from './useCrystalImport';

interface ImportCrystalButtonProps {
  /** The page's import flow, shared with its `.crystal` drop zone. */
  readonly importer: CrystalImporter;
  readonly disabled?: boolean;
}

export function ImportCrystalButton({
  importer,
  disabled = false,
}: ImportCrystalButtonProps) {
  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        onClick={() => void importer.pick()}
        disabled={disabled || importer.isImporting || !!importer.incomplete}
      >
        {importer.isImporting ? 'Importing…' : 'Import .crystal'}
      </Button>
      {importer.isImporting ? (
        <Button variant='ghost' onClick={importer.discard}>
          Cancel import
        </Button>
      ) : null}
      <CrystalImportOutcome importer={importer} />
    </>
  );
}

/** A created file an import could not complete, to recover, for a flow with no button of its own (a drop). */
export function CrystalImportOutcome({ importer }: ImportCrystalButtonProps) {
  return importer.incomplete ? (
    <CommittedWorkspaceRecovery
      error={importer.incomplete}
      anotherLabel='Import another file'
      onAnother={importer.discard}
    />
  ) : null;
}
