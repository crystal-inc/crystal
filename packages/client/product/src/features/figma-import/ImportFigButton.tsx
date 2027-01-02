import { FileFigma } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import type { ImportDestination } from '@/features/import-jobs/ui/useNewFileImport';
import { useFigmaAccounts } from './useFigmaAccounts';
import { useFigFileImport } from './useFigFileImport';

/**
 * The import menu's row for a `.fig` file. Where the server can connect Figma accounts, the window
 * of `ImportFigmaButton` takes such a file instead.
 */
export function ImportFigButton(destination: ImportDestination) {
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
