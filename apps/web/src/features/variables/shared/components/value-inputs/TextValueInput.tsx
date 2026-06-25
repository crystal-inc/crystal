import type { AnyVariableValue, VariableType } from '@repo/engine/variables';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { useSyncedText } from '@/features/editor/core/values/hooks';
import { variableValueToSourceText } from '@/features/editor/core/values/resolve/format';

/** All numeric-resolving types -- shown as autocomplete suggestions in number inputs. */
const NUMERIC_TYPES: VariableType[] = ['number', 'dimension', 'opacity', 'fontWeight'];

interface TextValueInputProps {
  value: AnyVariableValue;
  onChange: (value: AnyVariableValue) => void;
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
  const { text, setText, setEditing } = useSyncedText(variableValueToSourceText(value));
  const effectiveType = variableType ?? (numeric ? 'number' : 'string');

  function handleCommit(committed: string) {
    const trimmed = committed.trim();

    if (numeric) {
      const source = trimmed || '0';
      onChange({ ...value, source } as AnyVariableValue);
      setText(source);
    } else {
      onChange({ ...value, source: committed } as AnyVariableValue);
      setText(committed);
    }
  }

  return (
    <ValueSourceInput
      text={text}
      onTextChange={(t) => {
        setEditing(true);
        setText(t);
        // Push to the parent on EVERY keystroke so the parent value is never
        // stale: the modal's Save reads `value` synchronously while the
        // blur-commit is debounced (150ms). Apply the SAME numeric normalization
        // as `handleCommit` (empty → '0') so a cleared field saved via Save can
        // never persist an unresolvable empty source.
        onChange({ ...value, source: numeric ? t.trim() || '0' : t } as AnyVariableValue);
      }}
      onCommit={(t) => {
        setEditing(false);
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
