import type { VariableType, TypedValue } from '@repo/engine/variables';
import { TEXT_CASE_OPTIONS, TEXT_DECORATION_OPTIONS } from '../../shared/constants';
import {
  ColorValueInput,
  NumberValueInput,
  StringValueInput,
  BooleanValueInput,
  SelectValueInput,
  TypographyValueInput,
  BoxShadowValueInput,
  BorderValueInput,
  GradientValueInput,
  CompositionValueInput,
} from './value-inputs';

interface Props {
  type: VariableType;
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
  /** Path of the variable being edited — excluded from autocomplete to prevent self-reference. */
  editingPath?: string;
}

export function ValueInputSwitch({ type, value, onChange, editingPath }: Props) {
  switch (type) {
    case 'typography':
      return <TypographyValueInput value={value} onChange={onChange} />;
    case 'boxShadow':
      return <BoxShadowValueInput value={value} onChange={onChange} />;
    case 'border':
      return <BorderValueInput value={value} onChange={onChange} />;
    case 'gradient':
      return <GradientValueInput value={value} onChange={onChange} />;
    case 'composition':
      return <CompositionValueInput value={value} onChange={onChange} />;

    case 'color':
      return (
        <ColorValueInput
          value={value as TypedValue<'color'>}
          onChange={onChange as (v: TypedValue<'color'>) => void}
        />
      );

    case 'dimension':
    case 'number':
    case 'opacity':
    case 'duration':
    case 'fontWeight':
      return <NumberValueInput value={value} onChange={onChange} variableType={type} excludePath={editingPath} />;

    case 'string':
    case 'fontFamily':
    case 'asset':
    case 'other':
      return <StringValueInput value={value} onChange={onChange} variableType={type} excludePath={editingPath} />;

    case 'boolean':
      return (
        <BooleanValueInput
          value={value as TypedValue<'boolean'>}
          onChange={onChange as (v: TypedValue<'boolean'>) => void}
        />
      );

    case 'textCase':
      return <SelectValueInput value={value} onChange={onChange} options={TEXT_CASE_OPTIONS} />;

    case 'textDecoration':
      return <SelectValueInput value={value} onChange={onChange} options={TEXT_DECORATION_OPTIONS} />;

    case 'cubicBezier':
      return <CubicBezierInput value={value} onChange={onChange} />;

    default:
      return null;
  }
}

/** Inline 4-value editor for cubic bezier curves. */
function CubicBezierInput({ value, onChange }: Omit<Props, 'type'>) {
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
          className="h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono text-center"
          value={v}
          onChange={(e) => handleIndex(i, e.target.value)}
        />
      ))}
    </div>
  );
}

