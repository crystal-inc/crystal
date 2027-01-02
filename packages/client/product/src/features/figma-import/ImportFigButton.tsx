import { FileFigma } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import {
  useFigFileImport,
  type FigmaImportDestination,
} from './useFigFileImport';

/** The import menu's row for a `.fig` file, which needs no Figma account. */
export function ImportFigButton(destination: FigmaImportDestination) {
  const importer = useFigFileImport(destination);
  return (
    <MenuRow
      icon={<FileFigma strokeWidth={1.5} />}
      disabled={destination.disabled}
      onClick={() => void importer.pick()}
    >
      .fig file
    </MenuRow>
  );
}
