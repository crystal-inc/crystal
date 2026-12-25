import type { ComponentProps } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';

/** Beside a full-width control of the panel, as tall as it: adds one more of what it lists. */
export function PanelAddButton({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: ComponentProps<'button'>['onClick'];
}) {
  return (
    <Tooltip label={label}>
      <Button
        aria-label={label}
        className='w-[30px] shrink-0 rounded-[8px] px-0'
        icon={<Plus aria-hidden='true' size={14} strokeWidth={1.5} />}
        onClick={onClick}
      />
    </Tooltip>
  );
}
