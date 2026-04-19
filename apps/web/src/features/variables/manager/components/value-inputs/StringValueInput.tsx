import { useState, useRef } from 'react';
import type { TypedValue, VariableType } from '@repo/engine/variables';
import { parseTypedValue } from '@repo/engine/variables';
import { VariableAutocomplete } from '@/features/variables/shared/components/VariableAutocomplete';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
  /** Actual variable type — used for expectedType on references. Default: 'string'. */
  variableType?: VariableType;
  /** Path of the variable being edited — excluded from autocomplete. */
  excludePath?: string;
}

function toText(value: TypedValue<VariableType>): string {
  if (value.kind === 'reference') return `{${value.path}}`;
  if (value.kind === 'expression') return value.expr;
  return String(value.value);
}

export function StringValueInput({ value, onChange, variableType = 'string', excludePath }: Props) {
  const [text, setText] = useState(() => toText(value));
  const focusedRef = useRef(false);

  const externalText = toText(value);
  if (!focusedRef.current && text !== externalText) {
    setText(externalText);
  }

  function handleCommit(committed: string) {
    const parsed = parseTypedValue(committed, variableType);
    onChange(parsed);
    setText(toText(parsed));
  }

  return (
    <VariableAutocomplete
      text={text}
      onTextChange={(t) => {
        focusedRef.current = true;
        setText(t);
        // Live update for strings so preview works
        onChange({ kind: 'raw', value: t });
      }}
      onCommit={(t) => {
        focusedRef.current = false;
        handleCommit(t);
      }}
      variableType={variableType}
      excludePath={excludePath}
      className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
    />
  );
}
