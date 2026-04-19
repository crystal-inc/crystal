import type { TypedValue, VariableType } from '@repo/engine/variables';
import { VARIABLE_INPUT_CLASS } from '@/features/variables/shared/constants';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

/** Inline 4-value editor for cubic bezier curves. */
export function CubicBezierInput({ value, onChange }: Props) {
  const tuple: [number, number, number, number] =
    value.kind === 'raw' && Array.isArray(value.value)
      ? (value.value as [number, number, number, number])
      : [0, 0, 1, 1];

  function handleIndex(index: number, raw: string) {
    const num = Number(raw);
    if (Number.isNaN(num)) return;
    const next = [...tuple] as [number, number, number, number];
    next[index] = num;
    onChange({ kind: 'raw', value: next });
  }

  return (
    <div className="grid grid-cols-4 gap-1">
      {tuple.map((v, i) => (
        <input
          key={i}
          className={`${VARIABLE_INPUT_CLASS} font-mono text-center`}
          value={v}
          onChange={(e) => handleIndex(i, e.target.value)}
        />
      ))}
    </div>
  );
}
