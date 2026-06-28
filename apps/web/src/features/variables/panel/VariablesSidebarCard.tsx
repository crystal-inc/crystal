import { VariablesView } from './VariablesView';

interface VariablesSidebarCardProps {
  /** ✕ — leave the card and return to the normal sidebar. */
  onClose: () => void;
  /** ⤢ — open the advanced variable manager. */
  onPopOut: () => void;
}

/**
 * The in-sidebar card shell for the variables drill-down. A white inset card
 * (mirroring the manager's `SetsSidebar` chrome) that fills the remaining
 * sidebar column and hands its inner content to the host-agnostic
 * `VariablesView`. The card owns no behavior — it's pure chrome around the view.
 */
export function VariablesSidebarCard({ onClose, onPopOut }: VariablesSidebarCardProps) {
  return (
    <div
      className="flex flex-col flex-1 min-h-0 m-2 rounded-lg overflow-hidden border border-[var(--panel-separator)]"
      style={{ background: 'var(--white)' }}
    >
      <VariablesView onClose={onClose} onPopOut={onPopOut} />
    </div>
  );
}
