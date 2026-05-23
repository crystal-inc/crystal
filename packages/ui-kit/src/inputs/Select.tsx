import { type JSX } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../utils/cn';

interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}

export function Select({ value, onChange, options, className }: SelectProps): JSX.Element {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'w-full h-7 rounded-md px-2 text-[11px] text-foreground-secondary cursor-pointer',
          'focus:outline-none focus:ring-1 focus:ring-primary',
          'appearance-none pr-6 transition-colors',
          className,
        )}
        style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <ChevronDown
        size={10}
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted"
      />
    </div>
  );
}
