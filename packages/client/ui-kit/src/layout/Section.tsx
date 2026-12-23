import { useState, type JSX } from 'react';
import { cn } from '../utils/cn';
import { ArrowSeparateVertical } from '../icons';

interface SectionProps {
  label: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  /** Controlled open state. When provided, `onOpenChange` should be too. */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** Override body classes (default: 12px horizontal, 10px bottom). */
  bodyClassName?: string;
  /** Override the header's height and horizontal padding (default: 36px, 12px). */
  headerClassName?: string;
  /**
   * Disables the header toggle while leaving a separate header action usable: a
   * section with nothing in it.
   */
  toggleDisabled?: boolean;
  /** The arrows at the row's end, quiet while it is open. `false` hides it and keeps the section collapsible. */
  showDisclosure?: boolean;
  /**
   * Label typography tier. `'section'` (default) is a top-level section header;
   * `'label'` is a smaller sub-header for a section revealed under another (e.g.
   * Constraints under Position). Both read from the shared `--text-*` scale.
   */
  labelSize?: 'section' | 'label';
  /**
   * Item count shown after the label, decorative for assistive tech: the
   * body carries the items.
   */
  count?: number;
}

export function Section({
  label,
  children,
  defaultOpen = true,
  action,
  open: controlledOpen,
  onOpenChange,
  bodyClassName = 'px-3 pb-2.5',
  headerClassName = 'px-3',
  toggleDisabled = false,
  showDisclosure = true,
  labelSize = 'section',
  count,
}: SectionProps): JSX.Element {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const handleToggle = () => {
    if (isControlled) {
      onOpenChange?.(!open);
    } else {
      setUncontrolledOpen((prev) => !prev);
    }
  };

  return (
    <div>
      <div className={cn('flex h-9 w-full items-center', headerClassName)}>
        <button
          type='button'
          onClick={handleToggle}
          disabled={toggleDisabled}
          aria-expanded={open}
          className={`group/section flex min-w-0 flex-1 items-center gap-1.5 ${toggleDisabled ? 'cursor-default' : 'cursor-pointer'}`}
        >
          <span
            className={cn(
              labelSize === 'section' ? 'text-section-label' : 'text-label',
              'font-medium text-app-menu',
            )}
          >
            {label}
          </span>
          {count !== undefined ? (
            <span
              aria-hidden='true'
              className='text-caption text-app-label-muted'
            >
              {count}
            </span>
          ) : null}
          {showDisclosure ? (
            <span
              aria-hidden='true'
              className={cn(
                'ml-auto flex size-6 shrink-0 items-center justify-center text-app-label-muted transition-opacity motion-reduce:transition-none',
                open &&
                  'opacity-0 group-focus-visible/section:opacity-100 group-hover/section:opacity-100',
              )}
            >
              <ArrowSeparateVertical size={14} />
            </span>
          ) : null}
        </button>
        {action && (
          <div onClick={(event) => event.stopPropagation()}>{action}</div>
        )}
      </div>
      {open && (
        <div data-section-body='' className={bodyClassName}>
          {children}
        </div>
      )}
    </div>
  );
}
