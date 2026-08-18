import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';

interface InlineRenameInputProps {
  /** The current name, mirrored while the field is idle. */
  name: string;
  /** Receives the TRIMMED name on Enter or blur; Escape cancels. */
  onCommit: (next: string) => void;
  /**
   * Escape was pressed. A rename has nothing to do — the row keeps its name —
   * so this is for a row that exists only for the edit and has to go with it.
   */
  onCancel?: () => void;
  /**
   * Accessible name. A row that replaces its own label with this field has
   * nothing left to announce, so it passes one.
   */
  'aria-label'?: string;
  /**
   * Shown while the field is empty — which is the whole of a row being CREATED
   * rather than renamed, so it is where such a row says what to type.
   */
  placeholder?: string;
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
  onCancel,
  'aria-label': ariaLabel,
  placeholder,
  className,
}: InlineRenameInputProps) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
    onCancel,
  });

  return (
    <input
      aria-label={ariaLabel}
      placeholder={placeholder}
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
