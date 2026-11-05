import { useState, type ReactNode } from 'react';
import {
  AGENT_IMAGE_SEARCH_PROVIDER,
  AGENT_TOOL_STATUS_LABELS,
  agentToolGroupLabel,
} from '@/features/ai-agent/domain/aiNotices';
import type { AgentChatToolGroup as ToolGroup } from '@/features/agent/domain/agentChatBlocks';
import { ExternalBrowserLink } from '@/shared/components/ExternalBrowserLink';
import { AgentChatActivityItems } from './AgentChatActivity';
import { AgentChatToolRow } from './AgentChatToolRow';

export function AgentChatToolGroup({
  group,
  active,
  showRunning,
  timeline = false,
  children,
}: {
  group: ToolGroup;
  active: boolean;
  showRunning: boolean;
  timeline?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const failed = group.items.some((item) => item.status === 'failed');
  const running = group.items.some((item) => item.status === 'running');
  const name = group.items[0]!.name;
  const status = running ? 'running' : failed ? 'failed' : 'completed';
  const label = `${agentToolGroupLabel({ name, status })}${timeline && failed ? ` (${AGENT_TOOL_STATUS_LABELS.failed})` : ''}`;
  return (
    <div className={timeline ? 'relative min-w-0 pl-7' : 'min-w-0'}>
      <AgentChatToolRow
        label={label}
        labelContent={
          name === 'search_images' ? (
            <ImageSearchLabel label={label} />
          ) : undefined
        }
        active={showRunning && running}
        current={active}
        announceCurrent
        presentation={timeline ? 'timeline' : 'flat'}
        open={open}
        onOpenChange={setOpen}
      >
        {children ? (
          <AgentChatActivityItems>{children}</AgentChatActivityItems>
        ) : null}
      </AgentChatToolRow>
    </div>
  );
}

export function ImageSearchLabel({ label }: { label: string }) {
  const name = AGENT_IMAGE_SEARCH_PROVIDER.name;
  const index = label.lastIndexOf(name);
  if (index < 0) return label;
  return (
    <>
      {label.slice(0, index)}
      <ExternalBrowserLink
        href={AGENT_IMAGE_SEARCH_PROVIDER.url}
        className='underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
      >
        {name}
      </ExternalBrowserLink>
      {label.slice(index + name.length)}
    </>
  );
}
