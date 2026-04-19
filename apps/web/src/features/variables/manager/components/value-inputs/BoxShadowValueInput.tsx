import type { TypedValue, VariableType, BoxShadowValue } from '@repo/engine/variables';
import { BLACK } from '@repo/paint';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { TypedField } from './TypedField';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono flex-1 min-w-0';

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
          <TypedField label="X" labelWidth="w-16" typedValue={shadow.x} expectedType="dimension" onChange={(tv) => updateField('x', tv)} />
          <TypedField label="Y" labelWidth="w-16" typedValue={shadow.y} expectedType="dimension" onChange={(tv) => updateField('y', tv)} />
          <TypedField label="Blur" labelWidth="w-16" typedValue={shadow.blur} expectedType="dimension" onChange={(tv) => updateField('blur', tv)} />
          <TypedField label="Spread" labelWidth="w-16" typedValue={shadow.spread} expectedType="dimension" onChange={(tv) => updateField('spread', tv)} />
          <TypedField label="Color" labelWidth="w-16" typedValue={shadow.color} expectedType="color" onChange={(tv) => updateField('color', tv)} />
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
