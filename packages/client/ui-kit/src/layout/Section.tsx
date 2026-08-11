import { useState, type JSX } from 'react';
import { ChevronDown } from '../icons';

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
  /** Override the header's horizontal padding while preserving its height. */
  headerClassName?: string;
  /** Disables the header toggle while leaving a separate header action usable. */
  toggleDisabled?: boolean;
  /** Keeps the section collapsible while hiding its disclosure glyph. */
  showDisclosure?: boolean;
  /**
   * Label typography tier. `'section'` (default) is a top-level section header;
   * `'label'` is a smaller sub-header for a section revealed under another (e.g.
   * Constraints under Position). Both read from the shared `--text-*` scale.
   */
  labelSize?: 'section' | 'label';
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
    <div
      className='last:border-b-0'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <div className={`flex h-9 w-full items-center ${headerClassName}`}>
        <button
          type='button'
          onClick={handleToggle}
          disabled={toggleDisabled}
          aria-expanded={open}
          className={`flex min-w-0 flex-1 items-center gap-1 ${toggleDisabled ? 'cursor-default' : 'cursor-pointer'}`}
        >
          <span
            className={`${labelSize === 'section' ? 'text-section-label' : 'text-label'} font-medium text-foreground-secondary`}
          >
            {label}
          </span>
          {showDisclosure ? (
            <ChevronDown
              size={10}
              className={`text-editor-label-muted transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
            />
          ) : null}
        </button>
        {action && (
          <div onClick={(event) => event.stopPropagation()}>{action}</div>
        )}
      </div>
      {open && <div className={bodyClassName}>{children}</div>}
    </div>
  );
}
