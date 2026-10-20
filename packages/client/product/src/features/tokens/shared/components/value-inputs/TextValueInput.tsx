import type { AriaAttributes } from 'react';
import type {
  TokenValue,
  TokenType,
  TokenSourceGrammar,
} from '@repo/engine/tokens';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { useSyncedText } from '@/features/editor/core/values/hooks';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';

/** All numeric-resolving types -- shown as autocomplete suggestions in number inputs. */
const NUMERIC_TYPES: TokenType[] = [
  'number',
  'dimension',
  'opacity',
  'fontWeight',
];

interface TextValueInputProps extends Pick<
  AriaAttributes,
  'aria-describedby' | 'aria-invalid'
> {
  value: TokenValue;
  onChange: (value: TokenValue) => void;
  /** Actual token type -- used for expectedType on references. */
  tokenType?: TokenSourceGrammar;
  /** Path of the token being edited -- excluded from autocomplete. */
  excludePath?: string;
  /** When true, the source is trimmed on commit. When false, it commits verbatim. */
  numeric?: boolean;
}

export function TextValueInput({
  value,
  onChange,
  tokenType,
  excludePath,
  numeric = false,
  ...accessibility
}: TextValueInputProps) {
  const { text, setText, setEditing } = useSyncedText(
    tokenValueToSourceText(value),
  );
  const effectiveType = tokenType ?? (numeric ? 'number' : 'keyword');

  function handleCommit(committed: string) {
    if (numeric) {
      // A cleared numeric field stays CLEARED. It used to fall back to '0',
      // which is the very accident the empty-by-default seed exists to stop: a
      // number nobody chose that saves cleanly and reads exactly like one
      // somebody did. Nothing unresolvable reaches the store, because
      // `useTokenDraft` refuses to save while the value is empty.
      const source = committed.trim();
      onChange({ ...value, source } as TokenValue);
      setText(source);
    } else {
      onChange({ ...value, source: committed } as TokenValue);
      setText(committed);
    }
  }

  return (
    <ValueSourceInput
      {...accessibility}
      text={text}
      onTextChange={(t) => {
        setEditing(true);
        setText(t);
        // Push to the parent on EVERY keystroke so the parent value is never
        // stale: the modal's Save reads `value` synchronously while the
        // blur-commit is debounced (150ms). Same normalization as
        // `handleCommit`, so what Save sees mid-debounce is what a commit
        // would have written — an emptied field included.
        onChange({ ...value, source: numeric ? t.trim() : t } as TokenValue);
      }}
      onCommit={(t) => {
        setEditing(false);
        handleCommit(t);
      }}
      compatibleTypes={numeric ? NUMERIC_TYPES : undefined}
      tokenType={effectiveType}
      excludePath={excludePath}
      className={`h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none${numeric ? ' font-mono' : ''}`}
      // Not '0' any more: a placeholder standing in a field that no longer
      // falls back to zero would promise a value the form will refuse to save.
      placeholder={numeric ? 'Enter a number' : 'Enter a value'}
    />
  );
}
