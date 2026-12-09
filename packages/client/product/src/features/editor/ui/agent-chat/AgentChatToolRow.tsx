import type { ReactNode } from 'react';
import { ChevronDown } from '@repo/ui-kit/icons';
import { ActivityDot } from '@/shared/components/ActivityDot';

/** Controlled tool header, shared by individual calls and consecutive groups. */
export function AgentChatToolRow({
  label,
  labelContent,
  active,
  current,
  announceCurrent = false,
  presentation = 'timeline',
  open,
  onOpenChange,
  children,
}: {
  label: string;
  labelContent?: ReactNode;
  active: boolean;
  current: boolean;
  announceCurrent?: boolean;
  presentation?: 'flat' | 'timeline';
  open: boolean;
  onOpenChange(open: boolean): void;
  children?: ReactNode;
}) {
  const timeline = presentation === 'timeline';
  const header = (
    <>
      {timeline ? <AgentChatMarker active={active} inset /> : null}
      <span
        role={announceCurrent && current ? 'status' : undefined}
        aria-label={announceCurrent && current ? 'Current activity' : undefined}
        aria-atomic={(announceCurrent && current) || undefined}
        className={`min-w-0 truncate ${current ? 'agent-chat-current-label' : ''}`}
      >
        {labelContent ?? label}
      </span>
    </>
  );
  return children ? (
    <details
      aria-label={label}
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
      className={`min-w-0 text-title text-app-label-muted ${timeline ? 'leading-5' : 'leading-6'}`}
    >
      <summary
        aria-expanded={open}
        className={`relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] pr-2 focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden ${timeline ? 'py-0.5 hover:bg-app-control-hover' : 'w-fit max-w-full'}`}
      >
        {header}
        <ChevronDown
          aria-hidden='true'
          size={12}
          className={
            timeline
              ? 'ml-auto shrink-0'
              : `shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`
          }
        />
      </summary>
      {children}
    </details>
  ) : (
    <div
      role='group'
      aria-label={label}
      className={`relative flex min-w-0 items-center gap-2 pr-2 text-title text-app-label-muted ${timeline ? 'py-0.5 leading-5' : 'py-1 leading-6'}`}
    >
      {header}
    </div>
  );
}

export function AgentChatMarker({
  active = false,
  inset = false,
}: {
  active?: boolean;
  inset?: boolean;
}) {
  return (
    <span
      className={`absolute top-[9px] flex ${inset ? '-left-[23px]' : 'left-[5px]'}`}
    >
      <ActivityDot active={active} />
    </span>
  );
}
