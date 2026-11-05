import { useCallback, useState, type ReactNode } from 'react';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { ChevronDown } from '@repo/ui-kit/icons';
import { AgentChatToolRow } from './AgentChatToolRow';

/** Shared progress row; content adds the same disclosure used by tool histories. */
export function AgentChatActivity({
  label,
  labelContent,
  active,
  name = label,
  content = 'history',
  timeline = false,
  children,
}: {
  label: string;
  labelContent?: ReactNode;
  active: boolean;
  name?: string;
  content?: 'history' | 'preview';
  timeline?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (timeline)
    return (
      <div className='relative min-w-0 pl-7'>
        <AgentChatToolRow
          label={name}
          labelContent={labelContent ?? label}
          active={active}
          current={active}
          open={open}
          onOpenChange={setOpen}
        >
          {children ? (
            <div className='mt-2 flex min-w-0 flex-col gap-1.5'>
              {content === 'preview' && !open ? null : children}
            </div>
          ) : null}
        </AgentChatToolRow>
      </div>
    );
  const caption = (
    <span
      role={active ? 'status' : undefined}
      aria-label={active ? 'Current activity' : undefined}
      aria-atomic={active || undefined}
      className={active ? 'agent-chat-current-label' : undefined}
    >
      {labelContent ?? label}
    </span>
  );
  if (!children)
    return (
      <div
        role='group'
        aria-label={name}
        className='min-w-0 py-1 text-title leading-6 text-app-label-muted'
      >
        {caption}
      </div>
    );
  return (
    <AgentChatDisclosure name={name} label={caption} content={content}>
      {children}
    </AgentChatDisclosure>
  );
}

export function AgentChatDisclosure({
  label,
  name,
  content = 'content',
  children,
}: {
  label: ReactNode;
  name: string;
  content?: 'content' | 'history' | 'preview';
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      aria-label={name}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className='min-w-0'
    >
      <summary
        aria-expanded={open}
        className='flex w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-[8px] pr-2 text-title leading-6 text-app-label-muted focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'
      >
        {label}
        <ChevronDown
          aria-hidden='true'
          size={12}
          className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </summary>
      {content === 'history' ? (
        <AgentChatActivityItems>{children}</AgentChatActivityItems>
      ) : (
        <div className='mt-2 flex min-w-0 flex-col gap-1.5'>
          {content === 'preview' && !open ? null : children}
        </div>
      )}
    </details>
  );
}

const ACTIVITY_FADE_SIZE = '16px';
const ACTIVITY_FADE_MASK = edgeFadeMask('to bottom', '0px', ACTIVITY_FADE_SIZE);

export function AgentChatActivityItems({ children }: { children: ReactNode }) {
  const measureRef = useCallback((viewport: HTMLDivElement | null) => {
    if (!viewport) return;
    const content = viewport.firstElementChild;
    if (!(content instanceof HTMLElement)) return;
    const measure = () => {
      // Measure the unpadded content so the extra inset cannot create overflow itself.
      const overflowing = content.scrollHeight > viewport.clientHeight;
      viewport.toggleAttribute('data-overflowing', overflowing);
      viewport.style.paddingBottom = overflowing ? ACTIVITY_FADE_SIZE : '';
      viewport.style.maskImage = overflowing ? ACTIVITY_FADE_MASK : '';
      viewport.style.webkitMaskImage = overflowing ? ACTIVITY_FADE_MASK : '';
    };
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={measureRef}
      className='agent-chat-activity-viewport mt-1 max-h-50 overflow-y-auto overscroll-contain'
    >
      <div className='agent-chat-activity-items flex flex-col'>{children}</div>
    </div>
  );
}
