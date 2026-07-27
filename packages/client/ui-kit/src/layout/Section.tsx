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
  /** Override body container classes (default: `px-3 pb-3`). */
  bodyClassName?: string;
  /** Override the header's horizontal padding while preserving its height. */
  headerClassName?: string;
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
  bodyClassName = 'px-3 pb-3',
  headerClassName = 'pl-5 pr-3',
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
      {/* Header right inset (pr-3) matches the body's, so a header action (+, a
          toggle) lands in the SAME right column as the rows' gutter buttons. */}
      <div className={`flex items-center w-full py-3 ${headerClassName}`}>
        <button
          type='button'
          onClick={handleToggle}
          aria-expanded={open}
          className='flex items-center gap-1 flex-1 cursor-pointer'
        >
          <span
            className={`${labelSize === 'section' ? 'text-section-label' : 'text-label'} font-medium text-foreground-secondary`}
          >
            {label}
          </span>
          <ChevronDown
            size={10}
            className={`text-foreground-muted transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
          />
        </button>
        {action && <div onClick={(e) => e.stopPropagation()}>{action}</div>}
      </div>
      {open && <div className={bodyClassName}>{children}</div>}
    </div>
  );
}
