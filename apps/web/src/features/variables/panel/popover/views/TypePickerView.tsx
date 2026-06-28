import { Check } from 'lucide-react';
import { GENERAL_TYPE_OPTIONS, type GeneralTypeOption, type VariableType } from '@repo/engine/variables';
import type { VariableDraft } from '../../../shared/hooks';

interface TypePickerViewProps {
  /** The lifted draft — selections write straight into it. */
  draft: VariableDraft;
  /** The host pops back to the edit view after a pick. */
  onPicked: () => void;
}

/**
 * The create funnel re-presented as a vertical drill-down list. By `kind`:
 *
 *  - `leaf`     → one selectable row (`selectGeneral`).
 *  - `umbrella` → a selectable parent row (the general type) PLUS indented
 *                 child rows that specialize it.
 *  - `grouping` → a non-selectable group label, then indented child rows only
 *                 (a child is REQUIRED).
 *
 * `selectGeneral` no-ops when the general is unchanged, so calling it before
 * `selectChild` is always safe.
 */
export function TypePickerView({ draft, onPicked }: TypePickerViewProps) {
  const pickGeneral = (option: GeneralTypeOption) => {
    draft.selectGeneral(option);
    onPicked();
  };

  const pickChild = (option: GeneralTypeOption, child: VariableType) => {
    draft.selectGeneral(option);
    draft.selectChild(child);
    onPicked();
  };

  return (
    <div className="flex flex-col py-1">
      {GENERAL_TYPE_OPTIONS.map((option) => {
        const generalActive = draft.generalKey === option.general;

        if (option.kind === 'grouping') {
          // Non-selectable group label, then child rows only.
          return (
            <div key={option.general} className="flex flex-col">
              <span className="px-4 pt-2 pb-1 text-[10px] uppercase tracking-wide text-[var(--foreground-muted)]">
                {option.label}
              </span>
              {option.children.map((child) => (
                <TypeRow
                  key={child.type}
                  label={child.label}
                  indented
                  active={generalActive && draft.childType === child.type}
                  onClick={() => pickChild(option, child.type)}
                />
              ))}
            </div>
          );
        }

        // leaf + umbrella both have a selectable parent row (= the general type).
        // The parent is "active" when this general is chosen AND no child is.
        return (
          <div key={option.general} className="flex flex-col">
            <TypeRow
              label={option.label}
              active={generalActive && draft.childType === null}
              onClick={() => pickGeneral(option)}
            />
            {option.children.map((child) => (
              <TypeRow
                key={child.type}
                label={child.label}
                indented
                active={generalActive && draft.childType === child.type}
                onClick={() => pickChild(option, child.type)}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

interface TypeRowProps {
  label: string;
  active: boolean;
  indented?: boolean;
  onClick: () => void;
}

function TypeRow({ label, active, indented, onClick }: TypeRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ paddingLeft: indented ? 32 : 16 }}
      className={`flex items-center justify-between gap-2 w-full pr-4 py-1.5 text-[11px] text-left transition-colors ${
        active
          ? 'text-[var(--foreground)] bg-[var(--surface-hover)]'
          : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
      }`}
    >
      <span className="truncate">{label}</span>
      {active && <Check size={12} className="shrink-0 text-[var(--foreground)]" />}
    </button>
  );
}
