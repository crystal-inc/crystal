import type { ReactNode } from 'react';
import { PropertiesField } from './Field';
import { PropertiesStack } from './Stack';

export interface SplitFieldRow {
  readonly id: string;
  readonly left: ReactNode;
  readonly right: ReactNode;
  readonly gutter?: ReactNode;
}

/** Related field pairs share one continuous divider and the X/Y column spacing. */
export function PropertiesSplitFields({
  rows,
}: {
  rows: readonly SplitFieldRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <PropertiesField
      gutter={
        rows.some((row) => row.gutter) ? (
          <PropertiesStack gap='1.5'>
            {rows.map((row) => (
              <div
                key={row.id}
                className='flex h-control items-center gap-0.5 [&>button]:size-5'
              >
                {row.gutter}
              </div>
            ))}
          </PropertiesStack>
        ) : undefined
      }
    >
      <div className='relative'>
        <span
          aria-hidden='true'
          className='pointer-events-none absolute inset-y-0 left-1/2 border-l border-[var(--panel-separator)]'
        />
        <PropertiesStack gap='1.5'>
          {rows.map((row) => (
            <div
              key={row.id}
              className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
            >
              <div className='min-w-0 pr-2'>{row.left}</div>
              <div className='min-w-0 pl-2'>{row.right}</div>
            </div>
          ))}
        </PropertiesStack>
      </div>
    </PropertiesField>
  );
}
