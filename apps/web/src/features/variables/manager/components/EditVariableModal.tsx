import { useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { getDefaultValue, type VariableType, type TypedValue } from '@repo/engine/variables';
import { useVariableSet, useVariableActions } from '../../shared/hooks';
import { VARIABLE_TYPE_GROUPS, VARIABLE_TYPE_LABELS } from '../../shared/constants';
import { ValueInputSwitch } from './ValueInputSwitch';

interface EditVariableModalProps {
  setId: string;
  editPath: string | null;
  defaultType: VariableType | null;
  onClose: () => void;
}

export function EditVariableModal({ setId, editPath, defaultType, onClose }: EditVariableModalProps) {
  const variableSet = useVariableSet(setId);
  const { setVariable } = useVariableActions();

  const existing = editPath ? variableSet?.variables[editPath] : undefined;
  const isEditMode = editPath !== null && existing !== undefined;

  const [name, setName] = useState(existing?.name ?? editPath ?? '');
  const [type, setType] = useState<VariableType>(existing?.type ?? defaultType ?? 'color');
  const [value, setValue] = useState<TypedValue<VariableType>>(
    existing?.value ?? getDefaultValue(type),
  );
  const [description, setDescription] = useState(existing?.description ?? '');

  function handleTypeChange(newType: VariableType) {
    setType(newType);
    setValue(getDefaultValue(newType));
  }

  function handleSave() {
    const trimmedName = name.trim();
    if (!trimmedName) return;

    setVariable(setId, trimmedName, {
      name: trimmedName,
      type,
      value,
      description: description.trim() || undefined,
    });
    onClose();
  }

  return (
    <Dialog open onClose={onClose} backdrop className="w-[360px] p-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">
          {isEditMode ? 'Edit Variable' : 'New Variable'}
        </span>
        <button
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Body */}
      <div className="flex flex-col gap-3 px-4 py-3">
        {/* Name */}
        <fieldset className="flex flex-col gap-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">Name</label>
          <input
            className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. color.primary"
            autoFocus
          />
        </fieldset>

        {/* Type */}
        <fieldset className="flex flex-col gap-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">Type</label>
          <select
            className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            value={type}
            onChange={(e) => handleTypeChange(e.target.value as VariableType)}
            disabled={isEditMode}
          >
            {VARIABLE_TYPE_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.types.map((t) => (
                  <option key={t} value={t}>{VARIABLE_TYPE_LABELS[t]}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </fieldset>

        {/* Value */}
        <fieldset className="flex flex-col gap-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">Value</label>
          <ValueInputSwitch type={type} value={value} onChange={setValue} />
        </fieldset>

        {/* Description */}
        <fieldset className="flex flex-col gap-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">Description</label>
          <input
            className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional"
          />
        </fieldset>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          className="h-7 px-3 rounded-md text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={handleSave}
          disabled={!name.trim()}
        >
          Save
        </button>
      </div>
    </Dialog>
  );
}
