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
 * The gutter reserves at least ONE icon slot (`--panel-gutter`) whether a button
 * is there or not, so a button-less row's input ends on the same line as a
 * one-button row. A SECOND button grows the gutter by one more slot (+ the gap),
 * and the flex-1 content shrinks by exactly that — so a two-button row's input
 * is a touch narrower, and every two-button row matches every other because the
 * gutter buttons are all one footprint (`size-5`).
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
      {/* `[&>button]:size-5` normalises every gutter button to one footprint, so
          "two buttons" is the same width in every section (fill = corner). */}
      <div
        className="flex shrink-0 items-center justify-end gap-0.5 [&>button]:size-5"
        style={{ minWidth: 'var(--panel-gutter)' }}
      >
        {gutter}
      </div>
    </div>
  );
}

// One reserved column = the gutter slot + the 6px (gap-1.5) that separates it
// from the content, so a button-less row's margin matches a button row's layout.
const GUTTER_RESERVE = 'calc(var(--panel-gutter) + 6px)';
