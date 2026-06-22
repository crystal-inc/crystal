import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import {
  getDefaultVariableValue,
  validateVariableValue,
  validateName,
  type Variable,
  type VariableType,
  type AnyVariableValue,
} from '@repo/engine/variables';
import { useVariableSet, useVariableActions } from '@/features/editor/core/variables';
import { useUsageCount } from '../../shared/hooks';
import { ValueInputSwitch } from './ValueInputSwitch';

/**
 * Per-type scope lists. Every entry leads with `NONE` (= "no restriction
 * expressed") and `ALL_SCOPES` (= "every applicable slot"); the rest
 * narrows by type so the picker only surfaces scopes that match.
 */

const SCOPE_LABELS: Record<string, string> = {
  NONE: 'None',
  ALL_SCOPES: 'Show in all supported properties',
  TEXT_CONTENT: 'Text content',
  CORNER_RADIUS: 'Corner radius',
  WIDTH_HEIGHT: 'Width and height',
  GAP: 'Gap',
  STROKE_FLOAT: 'Stroke',
  OPACITY: 'Layer opacity',
  EFFECT_FLOAT: 'Effects',
  FONT_WEIGHT: 'Font weight',
  FONT_SIZE: 'Font size',
  LINE_HEIGHT: 'Line height',
  LETTER_SPACING: 'Letter spacing',
  PARAGRAPH_SPACING: 'Paragraph spacing',
  PARAGRAPH_INDENT: 'Paragraph indent',
  ALL_FILLS: 'Fill',
  FRAME_FILL: 'Frame',
  SHAPE_FILL: 'Shape',
  TEXT_FILL: 'Text',
  STROKE_COLOR: 'Stroke',
  EFFECT_COLOR: 'Effects',
  FONT_FAMILY: 'Font family',
  FONT_STYLE: 'Font style',
};

function scopes(...values: string[]) {
  return values.map((value) => ({ value, label: SCOPE_LABELS[value] ?? value }));
}

const SCOPES_BY_TYPE: Partial<Record<VariableType, { value: string; label: string }[]>> = {
  color:            scopes('NONE', 'ALL_SCOPES', 'ALL_FILLS', 'FRAME_FILL', 'SHAPE_FILL', 'TEXT_FILL', 'STROKE_COLOR', 'EFFECT_COLOR'),
  borderRadius:     scopes('NONE', 'ALL_SCOPES', 'CORNER_RADIUS'),
  sizing:           scopes('NONE', 'ALL_SCOPES', 'WIDTH_HEIGHT', 'GAP'),
  spacing:          scopes('NONE', 'ALL_SCOPES', 'WIDTH_HEIGHT', 'GAP'),
  dimension:        scopes('NONE', 'ALL_SCOPES', 'WIDTH_HEIGHT', 'GAP', 'CORNER_RADIUS'),
  borderWidth:      scopes('NONE', 'ALL_SCOPES', 'STROKE_FLOAT'),
  opacity:          scopes('NONE', 'ALL_SCOPES', 'OPACITY'),
  fontFamily:       scopes('NONE', 'ALL_SCOPES', 'FONT_FAMILY'),
  fontWeight:       scopes('NONE', 'ALL_SCOPES', 'FONT_WEIGHT'),
  fontSize:         scopes('NONE', 'ALL_SCOPES', 'FONT_SIZE'),
  lineHeight:       scopes('NONE', 'ALL_SCOPES', 'LINE_HEIGHT'),
  letterSpacing:    scopes('NONE', 'ALL_SCOPES', 'LETTER_SPACING'),
  paragraphSpacing: scopes('NONE', 'ALL_SCOPES', 'PARAGRAPH_SPACING'),
  string:           scopes('NONE', 'ALL_SCOPES', 'TEXT_CONTENT', 'FONT_FAMILY', 'FONT_STYLE', 'FONT_WEIGHT'),
  boolean:          scopes('NONE'),
  number:           scopes('NONE', 'ALL_SCOPES', 'TEXT_CONTENT', 'WIDTH_HEIGHT', 'GAP', 'CORNER_RADIUS', 'STROKE_FLOAT', 'EFFECT_FLOAT', 'OPACITY', 'FONT_WEIGHT', 'FONT_SIZE', 'LINE_HEIGHT', 'LETTER_SPACING', 'PARAGRAPH_SPACING', 'PARAGRAPH_INDENT'),
};

interface EditVariableModalProps {
  setId: string;
  editPath: string | null;
  defaultType: VariableType | null;
  onClose: () => void;
}

export function EditVariableModal({ setId, editPath, defaultType, onClose }: EditVariableModalProps) {
  const variableSet = useVariableSet(setId);
  const { setVariable, updateVariableAtomic } = useVariableActions();

  const existing = editPath ? variableSet?.variables[editPath] : undefined;
  const isEditMode = editPath !== null && existing !== undefined;

  // Type is fixed for the lifetime of the modal — edit takes it from the
  // existing variable, create takes it from the category plus-button. The
  // user can't change it from inside the modal.
  const type: VariableType = existing?.type ?? defaultType ?? 'color';

  const initialName = existing?.name ?? editPath ?? '';
  const [name, setName] = useState(initialName);
  const [value, setValue] = useState<AnyVariableValue>(
    existing?.value ?? getDefaultVariableValue(type),
  );
  const [description, setDescription] = useState(existing?.description ?? '');
  const [scopes, setScopes] = useState<string[]>(existing?.scopes ?? []);
  const [updateConsumers, setUpdateConsumers] = useState(true);

  // Surface "Update X usages" only when this is a real rename (path changed
  // on an existing variable) AND there are consumers to migrate.
  const usage = useUsageCount(editPath ?? '');
  const hasNameChanged = isEditMode && name !== initialName;
  const usageTotal = usage?.total ?? 0;
  const showConsentRow = hasNameChanged && usageTotal > 0;

  const isEmpty = name.trim() === '';
  const isDuplicate = !isEmpty && name !== editPath && name in (variableSet?.variables ?? {});

  // Run engine validators on the typed value + name. Only raw values get
  // range-checked — references and expressions resolve at display time
  // and surface errors via the broken-ref badge.
  const validationError = useMemo<string | null>(() => {
    if (isEmpty) return null;
    const nameCheck = validateName(name);
    if (!nameCheck.ok) return nameCheck.reason;
    const tokenCheck = validateVariableValue(type, value);
    if (!tokenCheck.ok) return tokenCheck.reason;
    return null;
  }, [name, type, value, isEmpty]);

  const canSave = !isEmpty && !isDuplicate && !validationError;

  function toggleScope(scope: string) {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function handleSave() {
    if (!canSave) return;

    const nextVariable: Variable = {
      name,
      type,
      value,
      description: description.trim() || undefined,
      scopes: scopes.length > 0 ? scopes : undefined,
    };

    if (isEditMode && editPath !== null) {
      // Rename (if path changed) + field update in ONE history entry. The
      // consent flag controls whether other variables' refs and node
      // bindings get rewritten to the new path.
      const result = await updateVariableAtomic(setId, editPath, name, nextVariable, { updateConsumers });
      if (result.conflict) return;
    } else {
      setVariable(setId, name, nextVariable);
    }
    onClose();
  }

  return (
    <Dialog open onClose={onClose} closeOnOutsideClick glass={false} className="w-[360px] p-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">
          {isEditMode ? 'Edit Variable' : 'New Variable'}
        </span>
        <button
          type="button"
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
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--foreground-muted)]">Name</span>
            <input
              className={`h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none ${isDuplicate ? 'ring-1 ring-red-400/50' : ''}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. color.primary"
              autoFocus
            />
          </label>
          {isDuplicate ? (
            <span className="text-[10px] text-red-400/80">A variable with this name already exists</span>
          ) : (
            <span className="text-[10px] text-[var(--foreground-muted)]">
              Use <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">.</code> to group variables — e.g.{' '}
              <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">color.primary</code> and{' '}
              <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">color.secondary</code> share a{' '}
              <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">color</code> group.
            </span>
          )}
        </fieldset>

        {/* Rename-consumer consent — only shown when this is a rename
            (existing variable, name changed) AND there are consumers to
            migrate. Default-checked: refs follow the renamed variable. */}
        {showConsentRow && (
          <label className="flex items-center gap-2 text-[11px] text-[var(--foreground-muted)]">
            <input
              type="checkbox"
              checked={updateConsumers}
              onChange={(e) => setUpdateConsumers(e.target.checked)}
            />
            <span>Update {usageTotal} usages across the workspace</span>
          </label>
        )}

        {/* Value */}
        <fieldset className="flex flex-col gap-1">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--foreground-muted)]">Value</span>
            <ValueInputSwitch type={type} value={value} onChange={setValue} editingPath={editPath ?? undefined} />
          </label>
        </fieldset>

        {/* Description */}
        <fieldset className="flex flex-col gap-1">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--foreground-muted)]">Description</span>
            <input
              className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional"
            />
          </label>
        </fieldset>

        {/* Scoping */}
        {SCOPES_BY_TYPE[type] && (
          <fieldset className="flex flex-col gap-1">
            <label className="text-[11px] text-[var(--foreground-muted)]">Scoping</label>
            <div className="flex flex-wrap gap-1">
              {SCOPES_BY_TYPE[type]?.map((scope) => {
                const active = scopes.includes(scope.value);
                return (
                  <button
                    key={scope.value}
                    type="button"
                    className={`h-6 px-2 rounded-md text-[10px] transition-colors ${
                      active
                        ? 'bg-[var(--foreground)] text-[var(--panel-bg)]'
                        : 'bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                    }`}
                    onClick={() => toggleScope(scope.value)}
                  >
                    {scope.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={handleSave}
          disabled={!canSave}
        >
          Save
        </button>
      </div>
      {validationError && !isDuplicate && !isEmpty && (
        <div className="px-4 pb-3 text-[10px] text-red-400/80">{validationError}</div>
      )}
    </Dialog>
  );
}
