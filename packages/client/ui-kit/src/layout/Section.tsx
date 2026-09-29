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
   * Draws the hairline under the section (suppressed on the last one). On by
   * default: a stack of sections reads as a list because of it. A surface that
   * separates its sections some other way — spacing, its own card — opts out
   * so the rule does not double up.
   */
  showSeparator?: boolean;
  /**
   * Label typography tier. `'section'` (default) is a top-level section header;
   * `'label'` is a smaller sub-header for a section revealed under another (e.g.
   * Constraints under Position). Both read from the shared `--text-*` scale.
   */
  labelSize?: 'section' | 'label';
  /**
   * Item count shown after the label, decorative for assistive tech — the
   * body carries the items.
   */
  count?: number;
}

/** Hoisted so the separator case keeps one object identity across renders. */
const SEPARATOR_STYLE = {
  borderBottom: '0.5px solid var(--panel-separator)',
} as const;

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
  showSeparator = true,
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
    <div
      className={showSeparator ? 'last:border-b-0' : undefined}
      style={showSeparator ? SEPARATOR_STYLE : undefined}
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
          {count !== undefined ? (
            <span
              aria-hidden='true'
              className='text-caption text-foreground-muted'
            >
              {count}
            </span>
          ) : null}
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
