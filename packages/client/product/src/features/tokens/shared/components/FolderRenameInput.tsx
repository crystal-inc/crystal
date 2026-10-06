import { useId, useRef, useState } from 'react';
import type { ParseResult } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';

interface FolderRenameInputProps {
  /** Tile metrics match the management overview's other rows. */
  appearance?: 'default' | 'tile';
  /** The folder's current dot-path (e.g. `"brand"` or `"brand.tone"`). */
  currentPath: string;
  /**
   * Validates and normalizes the user's draft. Defaults to a trim-only
   * parser. The parent supplies a richer parser to reject empty inputs and
   * collisions with existing paths.
   */
  parse?: (input: string) => ParseResult<string>;
  /** Fires with the parsed (validated, trimmed) new path. */
  onCommit: (newPath: string) => Promise<boolean>;
  /** Fires when the user presses Escape — parent should tear down editing. */
  onCancel: () => void;
  /** Accessible name of the field. Default "New name". */
  label?: string;
  /** Shown when `onCommit` resolves false. Default "Could not rename group". */
  failureMessage?: string;
  /**
   * A field that NAMES something new: leaving it empty abandons the creation
   * (`onCancel`) instead of holding the field open with an error. A rename
   * keeps the error — its thing already exists.
   */
  cancelWhenBlurredEmpty?: boolean;
}

const defaultParse = (input: string): ParseResult<string> => ({
  ok: true,
  value: input.trim(),
});

/**
 * Inline rename input for a folder row. It waits for persistence before the
 * parent closes editing and retains a failed draft so the user can retry.
 * Validation lives in the parent's `parse` (rejecting empty / unchanged /
 * colliding new paths).
 */
export function FolderRenameInput({
  appearance = 'default',
  currentPath,
  parse = defaultParse,
  onCommit,
  onCancel,
  label = 'New name',
  failureMessage = 'Could not rename group',
  cancelWhenBlurredEmpty = false,
}: FolderRenameInputProps) {
  const [draft, setDraft] = useState(currentPath);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const failedDraftRef = useRef<string | null>(null);
  const skipBlur = useRef(false);
  const errorId = useId();

  const commit = async () => {
    if (savingRef.current || failedDraftRef.current === draft) return;
    const parsed = parse(draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const succeeded = await onCommit(parsed.value).catch(() => false);
    savingRef.current = false;
    setSaving(false);
    if (!succeeded) {
      failedDraftRef.current = draft;
      setError(failureMessage);
    }
  };
  // The reason is DESCRIBED by the field, never part of its name: inside the
  // label it would rename the field the moment a name is refused.
  return (
    <div
      className={cn(
        'flex w-full flex-col text-label',
        appearance === 'tile' ? 'gap-1' : 'gap-0.5 pr-3 py-1',
      )}
    >
      <label className='flex'>
        <span className='sr-only'>{label}</span>
        <input
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onFocus={(e) => e.currentTarget.select()}
          value={draft}
          readOnly={saving}
          onChange={(e) => {
            setDraft(e.currentTarget.value);
            failedDraftRef.current = null;
            if (error) setError(null);
          }}
          onBlur={() => {
            if (skipBlur.current) {
              skipBlur.current = false;
              return;
            }
            if (cancelWhenBlurredEmpty && draft.trim() === '') {
              onCancel();
              return;
            }
            void commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            }
            if (e.key === 'Escape') {
              skipBlur.current = true;
              onCancel();
            }
          }}
          className={cn(
            'w-full border-none text-label text-foreground outline-none',
            appearance === 'tile'
              ? 'h-[30px] rounded-md bg-app-tile px-2 font-medium'
              : 'h-5 rounded bg-[var(--panel-input-bg)] px-1',
            error && 'ring-1 ring-[var(--danger)]',
          )}
        />
      </label>
      {error && (
        <span id={errorId} className='px-1 text-caption text-danger'>
          {error}
        </span>
      )}
    </div>
  );
}
