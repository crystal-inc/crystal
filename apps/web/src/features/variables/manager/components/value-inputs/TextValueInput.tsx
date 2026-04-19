import type { TypedValue, VariableType } from '@repo/engine/variables';
import { parseTypedValue } from '@repo/engine/variables';
import { VariableAutocomplete } from '@/features/variables/shared/components/VariableAutocomplete';
import { useSyncedText } from '@/features/variables/shared/hooks/useSyncedText';
import { typedValueToText } from '@/features/variables/shared/domain/format';

/** All numeric-resolving types -- shown as autocomplete suggestions in number inputs. */
const NUMERIC_TYPES: VariableType[] = ['number', 'dimension', 'opacity', 'duration', 'fontWeight'];

interface TextValueInputProps {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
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
  const { text, setText, focusedRef } = useSyncedText(typedValueToText(value));

  function handleCommit(committed: string) {
    const trimmed = committed.trim();
    const effectiveType = variableType ?? (numeric ? 'number' : 'string');

    if (numeric) {
      if (!trimmed) {
        onChange({ kind: 'raw', value: 0 });
        setText('0');
        return;
      }

      const parsed = parseTypedValue(trimmed, effectiveType);

      if (parsed.kind !== 'raw') {
        onChange(parsed);
        setText(typedValueToText(parsed));
        return;
      }

      const num = typeof parsed.value === 'number' ? parsed.value : Number(parsed.value);
      if (!Number.isFinite(num)) {
        onChange({ kind: 'raw', value: 0 });
        setText('0');
        return;
      }

      onChange({ kind: 'raw', value: num });
      setText(String(num));
    } else {
      const parsed = parseTypedValue(committed, effectiveType);
      onChange(parsed);
      setText(typedValueToText(parsed));
    }
  }

  return (
    <VariableAutocomplete
      text={text}
      onTextChange={(t) => {
        focusedRef.current = true;
        setText(t);
        if (!numeric) {
          onChange({ kind: 'raw', value: t });
        }
      }}
      onCommit={(t) => {
        focusedRef.current = false;
        handleCommit(t);
      }}
      compatibleTypes={numeric ? NUMERIC_TYPES : undefined}
      variableType={variableType ?? (numeric ? 'number' : 'string')}
      excludePath={excludePath}
      className={`h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none${numeric ? ' font-mono' : ''}`}
      placeholder={numeric ? '0' : undefined}
    />
  );
}
