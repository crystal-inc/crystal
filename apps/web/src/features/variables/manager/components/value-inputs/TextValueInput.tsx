import type { AnyToken, VariableType } from '@repo/engine/variables';
import { VariableAutocomplete } from '@/features/variables/shared/components/VariableAutocomplete';
import { useSyncedText } from '@/features/variables/shared/hooks';
import { tokenToSourceText } from '@/features/variables/shared/domain/format';

/** All numeric-resolving types -- shown as autocomplete suggestions in number inputs. */
const NUMERIC_TYPES: VariableType[] = ['number', 'dimension', 'opacity', 'fontWeight'];

interface TextValueInputProps {
  value: AnyToken;
  onChange: (value: AnyToken) => void;
  /** Actual variable type -- used for expectedType on references. */
  variableType?: VariableType;
  /** Path of the variable being edited -- excluded from autocomplete. */
  excludePath?: string;
  /** When true, commits parse as numeric (fallback 0). When false, commits as string. */
  numeric?: boolean;
}

export function TextValueInput({
  value,
  onChange,
  variableType,
  excludePath,
  numeric = false,
}: TextValueInputProps) {
  const { text, setText, focusedRef } = useSyncedText(tokenToSourceText(value));
  const effectiveType = variableType ?? (numeric ? 'number' : 'string');

  function handleCommit(committed: string) {
    const trimmed = committed.trim();

    if (numeric) {
      const source = trimmed || '0';
      onChange({ ...value, source } as AnyToken);
      setText(source);
    } else {
      onChange({ ...value, source: committed } as AnyToken);
      setText(committed);
    }
  }

  return (
    <VariableAutocomplete
      text={text}
      onTextChange={(t) => {
        focusedRef.current = true;
        setText(t);
        if (!numeric) {
          onChange({ ...value, source: t } as AnyToken);
        }
      }}
      onCommit={(t) => {
        focusedRef.current = false;
        handleCommit(t);
      }}
      compatibleTypes={numeric ? NUMERIC_TYPES : undefined}
      variableType={effectiveType}
      excludePath={excludePath}
      className={`h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none${numeric ? ' font-mono' : ''}`}
      placeholder={numeric ? '0' : undefined}
    />
  );
}
