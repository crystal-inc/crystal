import {
  type CompositeVariableValue,
  type BoxShadowPart,
  type PrimitiveVariableValue,
  type PrimitiveVariableType,
  type AnyVariableValue,
  hasParts,
  hasSource,
  isMultiShadow,
} from '@repo/engine/variables';
import { ChevronDown, ChevronRight, Plus, Trash2 } from '@repo/ui-kit/icons';
import { useState } from 'react';
import { TypedField } from './TypedField';
import { VariableSelect } from '@/features/editor/ui/values/VariableInput';

interface Props {
  value: CompositeVariableValue<'boxShadow'>;
  onChange: (value: CompositeVariableValue<'boxShadow'>) => void;
}

const SHADOW_TYPES = ['dropShadow', 'innerShadow'] as const;

function createDefaultShadow(): BoxShadowPart {
  return {
    type: 'dropShadow',
    color: '#00000040',
    x: '0',
    y: '4',
    blur: '8',
    spread: '0',
  };
}

function ShadowEntry({
  shadow,
  index,
  canRemove,
  onChange,
  onRemove,
}: {
  shadow: BoxShadowPart;
  index: number;
  canRemove: boolean;
  onChange: (s: BoxShadowPart) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(true);

  function updateField(
    field: keyof BoxShadowPart,
    value: PrimitiveVariableValue<PrimitiveVariableType>,
  ) {
    onChange({ ...shadow, [field]: (value as AnyVariableValue & { source: string }).source });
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
        <span className="text-caption text-[var(--foreground-muted)] flex-1">
          Shadow {index + 1}
        </span>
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
            <span className="text-caption text-[var(--foreground-muted)] w-16 shrink-0">Type</span>
            <VariableSelect
              className="flex-1 min-w-0"
              value={shadow.type}
              onChange={(e) =>
                onChange({ ...shadow, type: e.target.value as BoxShadowPart['type'] })
              }
            >
              {SHADOW_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </VariableSelect>
          </div>
          <TypedField
            label="X"
            labelWidth="w-16"
            value={{ type: 'dimension', source: shadow.x }}
            expectedType="dimension"
            onChange={(t) => updateField('x', t)}
          />
          <TypedField
            label="Y"
            labelWidth="w-16"
            value={{ type: 'dimension', source: shadow.y }}
            expectedType="dimension"
            onChange={(t) => updateField('y', t)}
          />
          <TypedField
            label="Blur"
            labelWidth="w-16"
            value={{ type: 'dimension', source: shadow.blur }}
            expectedType="dimension"
            onChange={(t) => updateField('blur', t)}
          />
          <TypedField
            label="Spread"
            labelWidth="w-16"
            value={{ type: 'dimension', source: shadow.spread }}
            expectedType="dimension"
            onChange={(t) => updateField('spread', t)}
          />
          <TypedField
            label="Color"
            labelWidth="w-16"
            value={{ type: 'color', source: shadow.color }}
            expectedType="color"
            onChange={(t) => updateField('color', t)}
          />
        </div>
      )}
    </div>
  );
}

export function BoxShadowValueInput({ value, onChange }: Props) {
  // If the token has a whole-composite source (reference), show a text input
  if (hasSource(value)) {
    return (
      <input
        className="h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono"
        value={value.source}
        onChange={(e) => onChange({ type: 'boxShadow', source: e.target.value })}
        placeholder="{variable.reference}"
      />
    );
  }

  // Normalize parts to array
  const rawParts = hasParts(value) ? value.parts : null;
  const shadows: BoxShadowPart[] =
    rawParts === null
      ? [createDefaultShadow()]
      : isMultiShadow(rawParts)
        ? [...rawParts]
        : [rawParts];

  function updateShadows(next: BoxShadowPart[]) {
    const parts = next.length === 1 ? next[0]! : next;
    onChange({ type: 'boxShadow', parts });
  }

  function handleChange(index: number, shadow: BoxShadowPart) {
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
        className="flex items-center gap-1 text-caption text-[var(--foreground-muted)] hover:text-[var(--foreground)] self-start"
        onClick={handleAdd}
      >
        <Plus size={10} />
        Add Shadow
      </button>
    </div>
  );
}
