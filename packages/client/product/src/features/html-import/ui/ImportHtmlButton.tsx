import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { FileCode } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { plainHtmlFormat } from '../core/htmlDesignFormat';
import { importHtmlDesign } from '../core/importHtmlDesign';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
}

/** The import menu's row for an HTML file. */
export function ImportHtmlButton({
  onImported,
  location,
  origin,
  disabled = false,
}: Props) {
  const importer = useNewFileImport({
    location,
    origin,
    onImported,
    disabled,
    accept: { label: 'HTML', extensions: ['html', 'htm'] },
    importer: (file, options) =>
      importHtmlDesign(plainHtmlFormat, file, options),
  });
  return (
    <MenuRow
      icon={<FileCode strokeWidth={1.5} />}
      disabled={disabled}
      onClick={() => {
        importer.pick();
      }}
    >
      .html file
    </MenuRow>
  );
}
