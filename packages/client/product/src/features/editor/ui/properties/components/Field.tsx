import type { ReactNode } from 'react';

interface PropertiesFieldProps {
  /** The row's inputs — fill the content zone and stop at an existing gutter. */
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
 * the panel when they are present.
 *
 * A SECOND button grows the gutter by one more slot (+ the gap), and the flex-1
 * content shrinks by exactly that — so a two-button row's input is a touch
 * narrower, and every two-button row matches every other because the gutter
 * buttons are all one footprint (`size-5`).
 * - **With button(s)** → a flex row `[content flex-1][gutter]`.
 * - **Without** → the content spans the full row and no empty gutter is added.
 */
export function PropertiesField({
  children,
  gutter,
  className,
}: PropertiesFieldProps) {
  if (!gutter) {
    return <div className={className}>{children}</div>;
  }
  return (
    <div className={`flex items-center gap-1.5 ${className ?? ''}`}>
      <div className='min-w-0 flex-1'>{children}</div>
      {/* `[&>button]:size-5` normalises every gutter button to one footprint, so
          "two buttons" is the same width in every section (fill = corner). */}
      <div
        className='flex shrink-0 items-center justify-end gap-0.5 [&>button]:size-5'
        style={{ minWidth: 'var(--panel-gutter)' }}
      >
        {gutter}
      </div>
    </div>
  );
}
