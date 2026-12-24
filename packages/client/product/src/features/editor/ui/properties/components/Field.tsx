import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

interface PropertiesFieldProps {
  /** The row's inputs: fill the content zone and stop at an existing gutter. */
  children: ReactNode;
  /**
   * Auxiliary button(s) for the right gutter: a toggle, remove, add, run…
   * Pass one, or several (`<>…</>`) and the gutter grows to fit them, right-
   * aligned. Omit it entirely for a plain input row. NEVER put a value-control
   * here (flip, sizing toggle, select). Those are inputs, they go in `children`.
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
 * the panel, under the section headers' own actions, when they are present.
 *
 * A SECOND button grows the gutter by one more slot, and the flex-1 content
 * shrinks by exactly that, so every two-button row matches every other: the
 * gutter buttons are all one footprint (`--panel-gutter`).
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
    <div className={cn('flex items-center gap-1', className)}>
      <div className='min-w-0 flex-1'>{children}</div>
      <div
        className={PROPERTIES_GUTTER_CLASS}
        style={{ minWidth: 'var(--panel-gutter)' }}
      >
        {gutter}
      </div>
    </div>
  );
}

/** Every gutter button: one footprint, one icon size, one strength. */
const GUTTER_BUTTON_CLASS =
  '[&>button]:size-[var(--panel-gutter)] [&>button]:text-foreground-secondary [&>button>svg]:size-3.5 [&>fieldset>button]:size-[var(--panel-gutter)] [&>fieldset>button]:text-foreground-secondary [&>fieldset>button>svg]:size-3.5';

/**
 * The gutter column. It runs 4px into the panel's side padding, so a button's
 * icon, not its hover tile, ends on the line the fields end on.
 */
const PROPERTIES_GUTTER_CLASS = `-mr-1 flex shrink-0 items-center justify-end ${GUTTER_BUTTON_CLASS}`;
