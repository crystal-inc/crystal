import { useState, type JSX } from 'react';
import { ChevronDown } from 'lucide-react';

interface SectionProps {
  label: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}

export function Section({
  label,
  children,
  defaultOpen = true,
}: SectionProps): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className='last:border-b-0' style={{ borderBottom: '0.5px solid var(--panel-separator)' }}>
      <button
        type='button'
        onClick={() => setOpen((prev) => !prev)}
        className='flex items-center justify-between w-full px-4 pt-1.5 cursor-pointer'
      >
        <span className='text-[10px] uppercase tracking-widest text-foreground-muted'>
          {label}
        </span>
        <ChevronDown
          size={10}
          className={`text-foreground-muted transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
        />
      </button>
      {open && <div className='px-4 pb-2.5'>{children}</div>}
    </div>
  );
}
