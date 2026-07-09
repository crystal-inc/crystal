import type { ReactNode } from 'react';

interface PropertiesFieldProps {
  /** The row's inputs — fill the content zone and stop at the gutter line. */
  children: ReactNode;
  /**
   * Auxiliary buttons for the right gutter (0, 1, or 2 — a toggle, remove, add,
   * run…). They right-align in the reserved gutter; two grow it to fit. NEVER
   * put a value-control here (flip, sizing toggle, select) — those are inputs.
   */
  gutter?: ReactNode;
  /** Extra classes on the row (e.g. `items-start` when the content is tall). */
  className?: string;
}

/**
 * A property row split into a CONTENT zone (inputs, `flex-1`) and a right
 * GUTTER that holds only auxiliary buttons. The gutter always reserves at least
 * one icon slot (`--panel-gutter`) — even when empty — so every row's inputs
 * end on the same line and the side buttons line up in one vertical column. A
 * row with two aux buttons grows the gutter to fit both; a row with none keeps
 * the reserved gap (min width + height) rather than letting content sprawl to
 * the panel edge.
 */
export function PropertiesField({ children, gutter, className }: PropertiesFieldProps) {
  return (
    <div className={`flex items-center gap-1.5 ${className ?? ''}`}>
      <div className="min-w-0 flex-1">{children}</div>
      <div
        className="flex shrink-0 items-center justify-end gap-0.5 min-h-7"
        style={{ minWidth: 'var(--panel-gutter)' }}
      >
        {gutter}
      </div>
    </div>
  );
}
