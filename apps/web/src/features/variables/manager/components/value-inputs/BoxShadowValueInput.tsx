import type { TypedValue, VariableType, BoxShadowValue } from '@repo/engine/variables';
import { getDefaultValue } from '@repo/engine/variables';
import { rgbaToHex, hexToRgba, rgbaToCss, isRGBA, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono flex-1 min-w-0';

function TypedField({
  label,
  typedValue,
  expectedType,
  onChange,
}: {
  label: string;
  typedValue: TypedValue<VariableType>;
  expectedType: VariableType;
  onChange: (tv: TypedValue<VariableType>) => void;
}) {
  const isRef = typedValue.kind === 'reference';

  return (
    <div className="flex items-center gap-2">
      <span className="text-[10px] text-[var(--foreground-muted)] w-16 shrink-0">{label}</span>
      <ReferenceInput
        referencePath={isRef ? typedValue.path : null}
        expectedType={expectedType}
        onSetReference={(path) => onChange({ kind: 'reference', path, expectedType })}
        onClearReference={() => onChange(getDefaultValue(expectedType))}
      >
        {expectedType === 'color' ? (
          <ColorField
            typedValue={typedValue as TypedValue<'color'>}
            onChange={onChange as (tv: TypedValue<'color'>) => void}
          />
        ) : (
          <input
            className={inputClass}
            type="number"
            value={typedValue.kind === 'raw' ? String(typedValue.value) : ''}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (!Number.isNaN(num)) onChange({ kind: 'raw', value: num });
            }}
          />
        )}
      </ReferenceInput>
    </div>
  );
}

function ColorField({
  typedValue,
  onChange,
}: {
  typedValue: TypedValue<'color'>;
  onChange: (tv: TypedValue<'color'>) => void;
}) {
  const rgba = typedValue.kind === 'raw' && isRGBA(typedValue.value) ? typedValue.value : BLACK;
  const hex = rgbaToHex(rgba);

  return (
    <div className="flex items-center gap-1.5 flex-1 min-w-0">
      <span
        className="w-5 h-5 rounded border border-[var(--panel-separator)] shrink-0"
        style={{ backgroundColor: rgbaToCss(rgba) }}
      />
      <input
        className={inputClass}
        value={hex}
        onChange={(e) => {
          const parsed = hexToRgba(e.target.value);
          if (parsed) onChange({ kind: 'raw', value: parsed });
        }}
      />
    </div>
  );
}

const SHADOW_TYPES = ['dropShadow', 'innerShadow'] as const;

function createDefaultShadow(): BoxShadowValue {
  return {
    x: { kind: 'raw', value: 0 },
    y: { kind: 'raw', value: 4 },
    blur: { kind: 'raw', value: 8 },
    spread: { kind: 'raw', value: 0 },
    color: { kind: 'raw', value: { ...BLACK, a: 0.25 } },
    type: 'dropShadow',
  };
}

function ShadowEntry({
  shadow,
  index,
  canRemove,
  onChange,
  onRemove,
}: {
  shadow: BoxShadowValue;
  index: number;
  canRemove: boolean;
  onChange: (s: BoxShadowValue) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(true);

  function updateField(field: keyof BoxShadowValue, tv: TypedValue<VariableType>) {
    onChange({ ...shadow, [field]: tv });
  }

  return (
    <div className="border border-[var(--panel-separator)] rounded-md overflow-hidden">
      <div className="flex items-center gap-1 px-2 py-1 bg-[var(--panel-input-bg)]">
        <button
          type="button"
          className="text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <span className="text-[10px] text-[var(--foreground-muted)] flex-1">Shadow {index + 1}</span>
        {canRemove && (
          <button
            type="button"
            className="text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
            onClick={onRemove}
          >
            <Trash2 size={10} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="flex flex-col gap-1.5 p-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-[var(--foreground-muted)] w-16 shrink-0">Type</span>
            <select
              className={inputClass}
              value={shadow.type}
              onChange={(e) => onChange({ ...shadow, type: e.target.value as BoxShadowValue['type'] })}
            >
              {SHADOW_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <TypedField label="X" typedValue={shadow.x} expectedType="dimension" onChange={(tv) => updateField('x', tv)} />
          <TypedField label="Y" typedValue={shadow.y} expectedType="dimension" onChange={(tv) => updateField('y', tv)} />
          <TypedField label="Blur" typedValue={shadow.blur} expectedType="dimension" onChange={(tv) => updateField('blur', tv)} />
          <TypedField label="Spread" typedValue={shadow.spread} expectedType="dimension" onChange={(tv) => updateField('spread', tv)} />
          <TypedField label="Color" typedValue={shadow.color} expectedType="color" onChange={(tv) => updateField('color', tv)} />
        </div>
      )}
    </div>
  );
}

export function BoxShadowValueInput({ value, onChange }: Props) {
  const raw = value.kind === 'raw' ? value.value : null;

  // Normalize to array
  const shadows: BoxShadowValue[] =
    raw === null ? [createDefaultShadow()] :
    Array.isArray(raw) ? (raw as BoxShadowValue[]) :
    [raw as BoxShadowValue];

  function updateShadows(next: BoxShadowValue[]) {
    onChange({ kind: 'raw', value: next.length === 1 ? next[0]! : next });
  }

  function handleChange(index: number, shadow: BoxShadowValue) {
    const next = [...shadows];
    next[index] = shadow;
    updateShadows(next);
  }

  function handleRemove(index: number) {
    const next = shadows.filter((_, i) => i !== index);
    updateShadows(next.length > 0 ? next : [createDefaultShadow()]);
  }

  function handleAdd() {
    updateShadows([...shadows, createDefaultShadow()]);
  }

  return (
    <div className="flex flex-col gap-1.5">
      {shadows.map((shadow, i) => (
        <ShadowEntry
          key={i}
          shadow={shadow}
          index={i}
          canRemove={shadows.length > 1}
          onChange={(s) => handleChange(i, s)}
          onRemove={() => handleRemove(i)}
        />
      ))}
      <button
        type="button"
        className="flex items-center gap-1 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] self-start"
        onClick={handleAdd}
      >
        <Plus size={10} />
        Add Shadow
      </button>
    </div>
  );
}
