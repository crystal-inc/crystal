import { CrystalMark } from '@/shared/components/CrystalMark';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * What tells a project from everything else in the sidebar: a Crystal file.
 * The open one's is in its row's colour; the others' are pale beside names that
 * are not, and come up to the name once the row is pointed at.
 */
export function ProjectMark({
  open = false,
  className,
}: {
  open?: boolean;
  className?: string;
}) {
  return (
    <CrystalMark
      className={cn(
        'size-4 shrink-0',
        !open &&
          'text-app-label-faint transition-colors group-hover/row:text-[var(--editor-list-text)]',
        className,
      )}
    />
  );
}
