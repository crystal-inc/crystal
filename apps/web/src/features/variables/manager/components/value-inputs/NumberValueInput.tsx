import { useState, useRef } from 'react';
import type { TypedValue, VariableType } from '@repo/engine/variables';
import { parseTypedValue } from '@repo/engine/variables';
import { VariableAutocomplete } from '@/features/variables/shared/components/VariableAutocomplete';

/** All numeric-resolving types — shown as autocomplete suggestions in number inputs. */
const NUMERIC_TYPES: VariableType[] = ['number', 'dimension', 'opacity', 'duration', 'fontWeight'];

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
  /** Actual variable type — used for expectedType on references. Default: 'number'. */
  variableType?: VariableType;
  /** Path of the variable being edited — excluded from autocomplete. */
  excludePath?: string;
}

function toText(value: TypedValue<VariableType>): string {
  if (value.kind === 'reference') return `{${value.path}}`;
  if (value.kind === 'expression') return value.expr;
  return String(value.value);
}

export function NumberValueInput({ value, onChange, variableType = 'number', excludePath }: Props) {
  const [text, setText] = useState(() => toText(value));
  const focusedRef = useRef(false);

  // Sync when external value changes while not focused
  const externalText = toText(value);
  if (!focusedRef.current && text !== externalText) {
    setText(externalText);
  }

  function handleCommit(committed: string) {
    const trimmed = committed.trim();
    if (!trimmed) {
      onChange({ kind: 'raw', value: 0 });
      setText('0');
      return;
    }

    const parsed = parseTypedValue(trimmed, variableType);

    // References and expressions are valid as-is
    if (parsed.kind !== 'raw') {
      onChange(parsed);
      setText(toText(parsed));
      return;
    }

    // For raw values, ensure it's a valid number
    const num = typeof parsed.value === 'number' ? parsed.value : Number(parsed.value);
    if (!Number.isFinite(num)) {
      // Reject NaN, Infinity, -Infinity, non-numeric strings
      onChange({ kind: 'raw', value: 0 });
      setText('0');
      return;
    }

    onChange({ kind: 'raw', value: num });
    setText(String(num));
  }

  return (
    <VariableAutocomplete
      text={text}
      onTextChange={(t) => {
        focusedRef.current = true;
        setText(t);
      }}
      onCommit={(t) => {
        focusedRef.current = false;
        handleCommit(t);
      }}
      compatibleTypes={NUMERIC_TYPES}
      variableType={variableType}
      excludePath={excludePath}
      className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono"
      placeholder="0"
    />
  );
}
