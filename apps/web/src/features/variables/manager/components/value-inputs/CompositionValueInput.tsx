import type { TypedValue, VariableType, CompositionValue } from '@repo/engine/variables';
import { getDefaultValue } from '@repo/engine/variables';
import { rgbaToHex, hexToRgba, rgbaToCss, isRGBA, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono flex-1 min-w-0';

/** Well-known composition keys and their expected types. */
const KNOWN_KEYS: Record<string, VariableType> = {
  backgroundColor: 'color',
  foregroundColor: 'color',
  borderColor: 'color',
  textColor: 'color',
  accentColor: 'color',
  width: 'dimension',
  height: 'dimension',
  padding: 'dimension',
  margin: 'dimension',
  gap: 'dimension',
  borderRadius: 'dimension',
  borderWidth: 'dimension',
  fontSize: 'dimension',
  lineHeight: 'dimension',
  letterSpacing: 'dimension',
  opacity: 'opacity',
  fontFamily: 'fontFamily',
  fontWeight: 'fontWeight',
};

const KNOWN_KEY_LIST = Object.keys(KNOWN_KEYS);

function inferType(key: string): VariableType {
  if (key in KNOWN_KEYS) return KNOWN_KEYS[key]!;
  if (key.toLowerCase().includes('color')) return 'color';
  if (key.toLowerCase().includes('opacity') || key.toLowerCase().includes('alpha')) return 'opacity';
  return 'string';
}

function RawValueField({
  typedValue,
  expectedType,
  onChange,
}: {
  typedValue: TypedValue<VariableType>;
  expectedType: VariableType;
  onChange: (tv: TypedValue<VariableType>) => void;
}) {
  if (expectedType === 'color') {
    const rgba =
      typedValue.kind === 'raw' && isRGBA(typedValue.value) ? typedValue.value : BLACK;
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

  if (expectedType === 'dimension' || expectedType === 'number' || expectedType === 'opacity') {
    return (
      <input
        className={inputClass}
        type="number"
        step={expectedType === 'opacity' ? 0.01 : 1}
        min={expectedType === 'opacity' ? 0 : undefined}
        max={expectedType === 'opacity' ? 1 : undefined}
        value={typedValue.kind === 'raw' ? String(typedValue.value) : ''}
        onChange={(e) => {
          const num = Number(e.target.value);
          if (!Number.isNaN(num)) onChange({ kind: 'raw', value: num });
        }}
      />
    );
  }

  return (
    <input
      className={inputClass}
      value={typedValue.kind === 'raw' ? String(typedValue.value) : ''}
      onChange={(e) => onChange({ kind: 'raw', value: e.target.value })}
    />
  );
}

function PropertyRow({
  propKey,
  typedValue,
  onChangeKey,
  onChangeValue,
  onRemove,
}: {
  propKey: string;
  typedValue: TypedValue<VariableType>;
  onChangeKey: (newKey: string) => void;
  onChangeValue: (tv: TypedValue<VariableType>) => void;
  onRemove: () => void;
}) {
  const expectedType = inferType(propKey);
  const isRef = typedValue.kind === 'reference';

  return (
    <div className="flex items-center gap-1.5">
      <select
        className="h-7 px-1 rounded-md text-[10px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none w-28 shrink-0"
        value={KNOWN_KEY_LIST.includes(propKey) ? propKey : '__custom__'}
        onChange={(e) => {
          if (e.target.value !== '__custom__') onChangeKey(e.target.value);
        }}
      >
        {KNOWN_KEY_LIST.map((k) => (
          <option key={k} value={k}>{k}</option>
        ))}
        {!KNOWN_KEY_LIST.includes(propKey) && (
          <option value="__custom__">{propKey}</option>
        )}
      </select>
      <ReferenceInput
        referencePath={isRef ? typedValue.path : null}
        expectedType={expectedType}
        onSetReference={(path) => onChangeValue({ kind: 'reference', path, expectedType })}
        onClearReference={() => onChangeValue(getDefaultValue(expectedType))}
      >
        <RawValueField
          typedValue={typedValue}
          expectedType={expectedType}
          onChange={onChangeValue}
        />
      </ReferenceInput>
      <button
        type="button"
        className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] shrink-0"
        onClick={onRemove}
      >
        <Trash2 size={10} />
      </button>
    </div>
  );
}

export function CompositionValueInput({ value, onChange }: Props) {
  const comp: CompositionValue =
    value.kind === 'raw' && typeof value.value === 'object' && value.value !== null && !Array.isArray(value.value)
      ? (value.value as CompositionValue)
      : {};

  const entries = Object.entries(comp);
  const [counter, setCounter] = useState(0);

  function update(next: CompositionValue) {
    onChange({ kind: 'raw', value: next });
  }

  function handleChangeKey(oldKey: string, newKey: string) {
    if (newKey === oldKey) return;
    const next: CompositionValue = {};
    for (const [k, v] of Object.entries(comp)) {
      next[k === oldKey ? newKey : k] = v;
    }
    // Reset value to match new type
    const newType = inferType(newKey);
    next[newKey] = getDefaultValue(newType);
    update(next);
  }

  function handleChangeValue(key: string, tv: TypedValue<VariableType>) {
    update({ ...comp, [key]: tv });
  }

  function handleRemove(key: string) {
    const next = { ...comp };
    delete next[key];
    update(next);
  }

  function handleAdd() {
    // Find first unused known key
    const usedKeys = new Set(Object.keys(comp));
    const available = KNOWN_KEY_LIST.find((k) => !usedKeys.has(k)) ?? `prop${counter}`;
    setCounter((c) => c + 1);
    const newType = inferType(available);
    update({ ...comp, [available]: getDefaultValue(newType) });
  }

  return (
    <div className="flex flex-col gap-1.5">
      {entries.map(([key, tv]) => (
        <PropertyRow
          key={key}
          propKey={key}
          typedValue={tv}
          onChangeKey={(newKey) => handleChangeKey(key, newKey)}
          onChangeValue={(newTv) => handleChangeValue(key, newTv)}
          onRemove={() => handleRemove(key)}
        />
      ))}
      <button
        type="button"
        className="flex items-center gap-1 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] self-start"
        onClick={handleAdd}
      >
        <Plus size={10} />
        Add Property
      </button>
    </div>
  );
}
