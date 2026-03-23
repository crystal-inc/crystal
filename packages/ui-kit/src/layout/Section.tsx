import { useState, type JSX } from 'react';
import { ChevronDown } from 'lucide-react';

interface SectionProps {
  label: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  action?: React.ReactNode;
}

export function Section({
  label,
  children,
  defaultOpen = true,
  action,
}: SectionProps): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className='last:border-b-0' style={{ borderBottom: '0.5px solid var(--panel-separator)' }}>
      <div className='flex items-center w-full px-3 pt-2 pb-1'>
        <button
          type='button'
          onClick={() => setOpen((prev) => !prev)}
          className='flex items-center gap-1 flex-1 cursor-pointer'
        >
          <span className='text-[12px] font-semibold text-foreground-secondary'>
            {label}
          </span>
          <ChevronDown
            size={10}
            className={`text-foreground-muted transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
          />
        </button>
        {action && <div onClick={(e) => e.stopPropagation()}>{action}</div>}
      </div>
      {open && <div className='px-3 pb-2'>{children}</div>}
    </div>
  );
}
