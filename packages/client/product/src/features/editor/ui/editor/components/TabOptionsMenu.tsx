import { useState } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { ChevronLeft, ChevronRight, MoreHorizontal } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { APP_SHELL_FOREGROUND_Z_INDEX } from '@/shared/app-shell/metrics';

export interface TabOption {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export type TabMenuItem =
  | TabOption
  | {
      readonly label: string;
      readonly disabled?: boolean;
      readonly items: readonly TabOption[];
    };

const itemClassName =
  'flex h-8 w-full items-center rounded-lg px-2.5 text-left text-section-label font-medium text-app-inverted-foreground transition-colors hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30 disabled:cursor-not-allowed disabled:opacity-40';

export function TabOptionsMenu({
  name,
  items,
  open,
  onOpenChange,
  triggerClassName,
  zIndex = APP_SHELL_FOREGROUND_Z_INDEX + 2,
}: {
  name: string;
  items: readonly TabMenuItem[];
  open: boolean;
  onOpenChange(open: boolean): void;
  triggerClassName: string;
  zIndex?: number;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const label = `${name} options`;
  return (
    <>
      <Tooltip text={open ? '' : 'Options'}>
        <button
          ref={setTrigger}
          type='button'
          aria-label={label}
          aria-haspopup='menu'
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(!open);
          }}
          className={triggerClassName}
        >
          <MoreHorizontal aria-hidden='true' size={12} strokeWidth={1.75} />
        </button>
      </Tooltip>
      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={() => onOpenChange(false)}
          placement='bottom-start'
          gap={6}
          surface='bare'
          zIndex={zIndex}
        >
          <TabOptionsList
            label={label}
            items={items}
            close={() => onOpenChange(false)}
          />
        </Popover>
      ) : null}
    </>
  );
}

function TabOptionsList({
  label,
  items,
  close,
}: {
  label: string;
  items: readonly TabMenuItem[];
  close(): void;
}) {
  const [sectionLabel, setSectionLabel] = useState<string | null>(null);
  const section = items.find(
    (item) => item.label === sectionLabel && 'items' in item,
  );
  const nested = section && 'items' in section ? section : undefined;
  return (
    <FloatingContainer
      role='menu'
      aria-label={nested?.label ?? label}
      tone='inverted'
      className='w-[160px] p-1.5'
    >
      {nested ? (
        <button
          type='button'
          role='menuitem'
          aria-label='Back'
          onClick={() => setSectionLabel(null)}
          className={`${itemClassName} gap-1`}
        >
          <ChevronLeft aria-hidden='true' size={12} />
          {nested.label}
        </button>
      ) : null}
      {(nested?.items ?? items).map((item) => (
        <button
          key={item.label}
          type='button'
          role='menuitem'
          disabled={item.disabled}
          aria-haspopup={'items' in item ? 'menu' : undefined}
          onClick={() => {
            if ('items' in item) {
              setSectionLabel(item.label);
            } else {
              close();
              item.onSelect();
            }
          }}
          className={`${itemClassName}${'items' in item ? ' justify-between' : ''}`}
        >
          {item.label}
          {'items' in item ? (
            <ChevronRight aria-hidden='true' size={12} />
          ) : null}
        </button>
      ))}
    </FloatingContainer>
  );
}
