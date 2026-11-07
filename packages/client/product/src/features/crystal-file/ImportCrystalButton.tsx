import { CommittedWorkspaceRecovery } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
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
      <CrystalImportOutcome importer={importer} disabled={disabled} />
    </>
  );
}

/**
 * What an import came to — a created file to recover, or warnings to accept before opening it —
 * for a flow that has no button of its own on the page (a drop).
 */
export function CrystalImportOutcome({
  importer,
  disabled = false,
}: ImportCrystalButtonProps) {
  const { pending } = importer;
  return (
    <>
      {importer.incomplete ? (
        <CommittedWorkspaceRecovery
          error={importer.incomplete}
          anotherLabel='Import another file'
          onAnother={importer.discard}
        />
      ) : null}
      {pending ? (
        // An import's outcome: keeps a closed import menu showing it.
        <div data-import-outcome className='flex flex-col gap-2'>
          <ImportWarningsSummary
            warnings={pending.warnings.map((entry) => entry.reason)}
          />
          <div className='flex items-center justify-end gap-2'>
            <Button variant='ghost' onClick={importer.discard}>
              Dismiss
            </Button>
            <Button
              variant='primary'
              disabled={disabled}
              onClick={importer.open}
            >
              Open file
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
