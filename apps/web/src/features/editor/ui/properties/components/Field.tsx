import type { ReactNode } from 'react';

interface PropertiesFieldProps {
  /** The row's inputs — fill the content zone and stop at the gutter line. */
  children: ReactNode;
  /**
   * Auxiliary button(s) for the right gutter — a toggle, remove, add, run…
   * Pass one, or several (`<>…</>`) and the gutter grows to fit them, right-
   * aligned. Omit it entirely for a plain input row. NEVER put a value-control
   * here (flip, sizing toggle, select) — those are inputs, they go in `children`.
   *
   * Adding a button to any row is just: `gutter={<IconButton … />}`.
   */
  gutter?: ReactNode;
  /** Extra classes on the row (e.g. `items-start` when the content is tall). */
  className?: string;
}

/**
 * A property row split into a CONTENT zone (inputs) and a right GUTTER that
 * holds only auxiliary buttons, so the side buttons line up in one column down
 * the panel and inputs never sprawl to the edge.
 *
 * The gutter is a FIXED `--panel-gutter` wide either way, so a row's input width
 * NEVER depends on how many buttons it has — every input across the panel ends
 * on the same line (a fill row's input is exactly as wide as a corner-radius
 * one). Its buttons right-align inside that fixed column.
 * - **With button(s)** → a flex row `[content flex-1][gutter]`.
 * - **Without** → NO empty gutter element (keeps the DOM clean); the reserved
 *   space is a plain `margin-right` on the content instead.
 */
export function PropertiesField({ children, gutter, className }: PropertiesFieldProps) {
  if (!gutter) {
    return (
      <div className={className} style={{ marginRight: GUTTER_RESERVE }}>
        {children}
      </div>
    );
  }
  return (
    <div className={`flex items-center gap-1.5 ${className ?? ''}`}>
      <div className="min-w-0 flex-1">{children}</div>
      <div
        className="flex shrink-0 items-center justify-end gap-0.5"
        style={{ width: 'var(--panel-gutter)' }}
      >
        {gutter}
      </div>
    </div>
  );
}

// One reserved column = the gutter slot + the 6px (gap-1.5) that separates it
// from the content, so a button-less row's margin matches a button row's layout.
const GUTTER_RESERVE = 'calc(var(--panel-gutter) + 6px)';
