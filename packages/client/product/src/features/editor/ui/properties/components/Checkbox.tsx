import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';

/**
 * A yes-or-no property: the box on the fields' left edge, then its name, which
 * can be pressed too. It takes one of the fields' two columns, so two of them
 * share a row.
 */
export function PropertiesCheckbox({
  label,
  checked,
  mixed,
  onChange,
}: {
  label: string;
  checked: boolean;
  /** The selected layers disagree. */
  mixed?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className='flex h-control min-w-0 items-center'>
      <Toggle id={id} checked={checked} mixed={mixed} onChange={onChange} />
      <label
        htmlFor={id}
        className='flex h-full min-w-0 flex-1 cursor-pointer items-center pl-1.5 text-control whitespace-nowrap text-foreground-secondary'
      >
        {label}
      </label>
    </div>
  );
}
