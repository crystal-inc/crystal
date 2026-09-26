import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import type { CrystalImporter } from './useCrystalImport';

interface ImportCrystalButtonProps {
  /** The page's import flow, shared with its `.crystal` drop zone. */
  readonly importer: CrystalImporter;
}

export function ImportCrystalButton({ importer }: ImportCrystalButtonProps) {
  const { pending } = importer;
  return (
    <>
      <Button
        icon={<FileUp aria-hidden='true' size={15} />}
        onClick={() => void importer.pick()}
        disabled={importer.isImporting}
      >
        {importer.isImporting ? 'Importing…' : 'Import .crystal'}
      </Button>
      {pending ? (
        <div className='flex flex-col gap-2'>
          <ImportWarningsSummary
            warnings={pending.warnings.map((entry) => entry.reason)}
          />
          <div className='flex items-center justify-end gap-2'>
            <Button variant='ghost' onClick={importer.discard}>
              Dismiss
            </Button>
            <Button variant='primary' onClick={importer.open}>
              Open workspace
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
