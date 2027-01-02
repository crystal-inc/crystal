import { FileOfKind } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { CRYSTAL_MARK_PATHS } from '@/shared/components/CrystalMark';

interface ImportCrystalButtonProps {
  /** The page's import flow, shared with its `.crystal` drop zone. */
  readonly importer: NewFileImporter;
  readonly disabled?: boolean;
}

/** A `.crystal` file: the sheet of the icon set with the mark on it. */
function CrystalFileIcon() {
  return (
    <FileOfKind>
      <g
        fill='currentColor'
        stroke='none'
        transform='translate(7.55 9.7) scale(0.11)'
      >
        {CRYSTAL_MARK_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </FileOfKind>
  );
}

/** The import menu's row for a `.crystal` file. */
export function ImportCrystalButton({
  importer,
  disabled = false,
}: ImportCrystalButtonProps) {
  return (
    <MenuRow
      icon={<CrystalFileIcon />}
      onClick={() => {
        importer.pick();
      }}
      disabled={disabled}
    >
      .crystal file
    </MenuRow>
  );
}
