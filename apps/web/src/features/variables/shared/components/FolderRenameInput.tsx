import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';

interface FolderRenameInputProps {
  /** The folder's current dot-path (e.g. `"brand"` or `"brand.tone"`). */
  currentPath: string;
  /**
   * Validates and normalizes the user's draft. Defaults to a trim-only
   * parser. The parent supplies a richer parser to reject empty inputs and
   * collisions with existing paths.
   */
  parse?: (input: string) => ParseResult<string>;
  /** Fires with the parsed (validated, trimmed) new path. */
  onCommit: (newPath: string) => void;
  /** Fires when the user presses Escape — parent should tear down editing. */
  onCancel: () => void;
}

const defaultParse = (input: string): ParseResult<string> => ({
  ok: true,
  value: input.trim(),
});

/**
 * Inline rename input for a folder row. Mirrors `SetRow.tsx`'s in-place
 * rename pattern: `useDraftEditor` handles Enter→commit + blur→commit +
 * Escape→cancel; we wrap onKeyDown to also bubble Escape so the parent can
 * tear down the editing state.
 *
 * Validation lives in the parent's `parse` (rejecting empty / unchanged /
 * colliding new paths) — `useDraftEditor` keeps the draft and surfaces the
 * error string so we render it inline below the input.
 */
export function FolderRenameInput({
  currentPath,
  parse = defaultParse,
  onCommit,
  onCancel,
}: FolderRenameInputProps) {
  const { error, bindings } = useDraftEditor<string, string>({
    external: currentPath,
    parse,
    onCommit,
  });
  return (
    <label className="flex flex-col gap-0.5 w-full pr-3 py-1 text-[11px]">
      <span className="sr-only">New name</span>
      <input
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        {...bindings}
        onKeyDown={(e) => {
          bindings.onKeyDown(e);
          if (e.key === 'Escape') onCancel();
        }}
        className={`h-5 w-full px-1 rounded text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none ${
          error ? 'ring-1 ring-red-400/50' : ''
        }`}
      />
      {error && (
        <span className="px-1 text-[10px] text-red-400/80">{error}</span>
      )}
    </label>
  );
}
