import { useCallback, useRef, type ChangeEvent, type Ref } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { importTokens } from '../operations/importExport';

/**
 * Extensions the canonical Token store import accepts. Stated once so the two
 * surfaces cannot drift into offering different file types for the same import.
 */
const TOKEN_FILE_ACCEPT = '.json,.tokens,.tokens.json';

/** The props the surface spreads onto the hidden picker it renders. */
interface TokenPickerInputProps {
  ref: Ref<HTMLInputElement>;
  type: 'file';
  accept: string;
  className: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}

export interface TokenImportPicker {
  /** Ask the user for a file — wire to a button or a menu item. */
  open: () => void;
  /**
   * Spread onto a single `<input>` the surface renders. The element has to
   * exist in the DOM for `open()` to have anything to click, which is why this
   * is props-to-render rather than something the hook mounts on its own.
   */
  inputProps: TokenPickerInputProps;
}

/**
 * "Import a Token file the user picks" — the hidden `input[type=file]`, the
 * accepted extensions, and the read → validate → replace handoff to
 * `importTokens`, as ONE unit.
 *
 * The Tokens panel imports from its tools menu. The hook keeps the file input,
 * canonical import, and failure reporting in one unit rather than letting a
 * future host create a second copy. The trust boundary is exactly where two
 * implementations would drift apart.
 */
export function useTokenImportPicker(): TokenImportPicker {
  const doc = useWorkspaceDoc();
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Clear before awaiting: re-picking the SAME file must fire `change`
      // again, and the element is reused across imports.
      event.target.value = '';
      if (!file) return;

      void importTokens(doc, file).then((result) => {
        // The editor's own notification channel, like every other failed
        // action here — `alert()` blocks the tab and is the one failure
        // surface the product does not otherwise use.
        if (!result.ok) notify(result.error, { error: true });
      });
    },
    [doc],
  );

  return {
    open: useCallback(() => inputRef.current?.click(), []),
    inputProps: {
      ref: inputRef,
      type: 'file',
      accept: TOKEN_FILE_ACCEPT,
      className: 'hidden',
      onChange: handleChange,
    },
  };
}
