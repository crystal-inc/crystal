import { FileFigma } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useFigmaAccounts } from './useFigmaAccounts';
import {
  useFigFileImport,
  type FigmaImportDestination,
} from './useFigFileImport';

/**
 * The import menu's row for a `.fig` file. Where the server can connect Figma accounts, the window
 * of `ImportFigmaButton` takes such a file instead.
 */
export function ImportFigButton(destination: FigmaImportDestination) {
  const importer = useFigFileImport(destination);
  const { available } = useFigmaAccounts();
  if (available) return null;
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
