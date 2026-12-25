import { Code } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { useOpenCodeProject } from './useOpenCodeProject';

interface OpenCodeProjectButtonProps {
  /** The page's `.crystal` import flow: an opened project arrives as one. */
  readonly importer: NewFileImporter;
  readonly disabled?: boolean;
}

/** The import menu's row for a project folder; shown only while the service that opens one runs. */
export function OpenCodeProjectButton({
  importer,
  disabled = false,
}: OpenCodeProjectButtonProps) {
  const project = useOpenCodeProject(importer);
  if (!project) return null;
  const { step, open } = project;
  return (
    <MenuRow
      icon={<Code strokeWidth={1.5} />}
      onClick={() => void open()}
      disabled={disabled || step !== null}
      aria-busy={step !== null}
    >
      {step ?? 'Open code project'}
    </MenuRow>
  );
}
