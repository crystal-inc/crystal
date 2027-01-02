import { FileCode } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import {
  useNewFileImport,
  type ImportDestination,
} from '@/features/import-jobs/ui/useNewFileImport';
import { importHtmlDesign } from '../core/importHtmlDesign';

/** The import menu's row for an HTML file. */
export function ImportHtmlButton(destination: ImportDestination) {
  const importer = useNewFileImport({
    ...destination,
    accept: { label: 'HTML', extensions: ['html', 'htm'] },
    importer: importHtmlDesign,
  });
  return (
    <MenuRow
      icon={<FileCode strokeWidth={1.5} />}
      disabled={destination.disabled}
      onClick={() => {
        importer.pick();
      }}
    >
      .html file
    </MenuRow>
  );
}
