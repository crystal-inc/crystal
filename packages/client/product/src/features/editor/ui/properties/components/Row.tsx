import type { ReactNode } from 'react';
import { PropertiesLabel } from './Label';

interface PropertiesRowProps {
  label: ReactNode;
  children: ReactNode;
}

/** Label + value row for a single property field. */
export function PropertiesRow({ label, children }: PropertiesRowProps) {
  return (
    <div className='flex items-center justify-between gap-2'>
      <PropertiesLabel>{label}</PropertiesLabel>
      {children}
    </div>
  );
}
