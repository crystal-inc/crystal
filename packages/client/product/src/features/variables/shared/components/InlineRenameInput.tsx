import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';

interface InlineRenameInputProps {
  /** The current name, mirrored while the field is idle. */
  name: string;
  /** Receives the TRIMMED name on Enter or blur; Escape cancels. */
  onCommit: (next: string) => void;
  /**
   * Accessible name. A row that replaces its own label with this field has
   * nothing left to announce, so it passes one.
   */
  'aria-label'?: string;
  /** Padding override — the only thing that differs between call sites. */
  className?: string;
}

/**
 * Rename a row in place: the row's label is replaced by a focused, pre-selected
 * field that commits on Enter or blur and cancels on Escape.
 *
 * NOT the same component as `FolderRenameInput`, which is deliberately separate:
 * that one commits ASYNCHRONOUSLY against persistence, holds a failed draft so
 * the user can retry, and validates through a `parse` callback. This one is the
 * synchronous case, where the caller has already decided the name is acceptable.
 */
export function InlineRenameInput({
  name,
  onCommit,
  'aria-label': ariaLabel,
  className,
}: InlineRenameInputProps) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      aria-label={ariaLabel}
      className={cn(
        'h-7 w-full rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none',
        className ?? 'px-2',
      )}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      {...bindings}
    />
  );
}
