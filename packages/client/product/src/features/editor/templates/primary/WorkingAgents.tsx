import { useId } from 'react';
import {
  AGENT_FRAME_GONE_NOTICE,
  agentChildCardLabel,
} from '@/features/ai-agent/domain/aiNotices';
import type { AgentChildItem } from '@/features/agent/domain/agentTimeline';
import {
  hasSessionRun,
  useAgentCanvasRuns,
} from '@/features/agent/hooks/useAgentCanvasRuns';
import { useAgentTimeline } from '@/features/agent/hooks/useAgentTimeline';
import { useRevealAgentFrame } from '@/features/agent/hooks/useRevealAgentFrame';
import { AgentWorkMark } from '@/features/agent/ui/AgentWorkMark';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { notify } from '@repo/ui-kit/feedback/notify';
import { AlertCircle, Check } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { CardSectionHeading } from './CardSectionHeading';
import { MainCanvasScope } from './MainCanvasScope';
import { useWorkSpace, type WorkSpaceSessionItem } from './WorkSpaceContext';

/** The open file's chats whose agent is at work now. */
export function useWorkingChats(): readonly WorkSpaceSessionItem[] {
  const { sessions } = useWorkSpace();
  const runs = useAgentCanvasRuns(useWorkspaceDoc());
  return sessions.filter(
    (session) => session.running || hasSessionRun(runs, session.id),
  );
}

const ROW_CLASS_NAME =
  'flex h-7 w-full min-w-0 items-center gap-2 rounded-[6px] px-1.5 text-left text-label transition-colors hover:bg-app-control-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** Said in words at a row's end, so the glyph before the name is not left to be guessed. */
const STATUS_CLASS_NAME = 'shrink-0 font-normal text-app-label-muted';

/** Who is at work on the file: each running chat, and under it the subagents of its turn. */
export function WorkingAgents({
  chats,
  open,
  setOpen,
}: {
  chats: readonly WorkSpaceSessionItem[];
  open: boolean;
  setOpen(open: boolean): void;
}) {
  const headingId = useId();
  return (
    <>
      <CardSectionHeading
        id={headingId}
        open={open}
        onToggle={() => setOpen(!open)}
      >
        Agents at work
      </CardSectionHeading>
      {open ? (
        <ul
          aria-labelledby={headingId}
          className='flex max-h-60 flex-col overflow-y-auto px-2.5'
          {...REPLAY_PRIVATE}
        >
          {chats.map((chat) => (
            <WorkingAgent key={chat.id} chat={chat} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function WorkingAgent({ chat }: { chat: WorkSpaceSessionItem }) {
  const { documentId, showSession } = useWorkSpace();
  const { timeline } = useAgentTimeline(chat.id, documentId);
  const subagents = (timeline.turns.at(-1)?.items ?? []).filter(
    (item) => item.kind === 'child',
  );
  return (
    <li>
      <button
        type='button'
        className={cn(ROW_CLASS_NAME, 'font-medium text-foreground')}
        onClick={() => showSession(chat.id)}
      >
        <AgentWorkMark />
        <OverflowFadeText title={chat.title} className='min-w-0 flex-1'>
          {chat.title}
        </OverflowFadeText>{' '}
        <span className={STATUS_CLASS_NAME}>Working</span>
      </button>
      {subagents.length > 0 ? (
        <ul aria-label={`Subagents of ${chat.title}`} className='pl-[22px]'>
          <MainCanvasScope>
            {subagents.map((subagent, index) => (
              <li key={subagent.childSessionId}>
                <SubagentRow subagent={subagent} index={index} />
              </li>
            ))}
          </MainCanvasScope>
        </ul>
      ) : null}
    </li>
  );
}

/** A subagent and how far it is; it leads to the frame it works on. */
function SubagentRow({
  subagent,
  index,
}: {
  subagent: AgentChildItem;
  index: number;
}) {
  const revealFrame = useRevealAgentFrame();
  const { frameId, done, status } = subagent;
  const finished = done && status === 'completed';
  const name = subagent.name ?? agentChildCardLabel(subagent.index ?? index);
  return (
    <button
      type='button'
      disabled={frameId === null}
      title={subagent.brief ?? undefined}
      className={cn(
        ROW_CLASS_NAME,
        'text-app-menu disabled:pointer-events-none',
      )}
      onClick={() => {
        if (frameId !== null && !revealFrame(frameId))
          notify(AGENT_FRAME_GONE_NOTICE.message);
      }}
    >
      {!done ? (
        <AgentWorkMark />
      ) : finished ? (
        <Check
          aria-hidden='true'
          size={16}
          strokeWidth={1.5}
          className='shrink-0 text-app-label-muted'
        />
      ) : (
        <AlertCircle
          aria-hidden='true'
          size={16}
          strokeWidth={1.5}
          className='shrink-0 text-app-label-muted'
        />
      )}
      <OverflowFadeText className='min-w-0 flex-1'>{name}</OverflowFadeText>{' '}
      <span className={STATUS_CLASS_NAME}>
        {!done ? 'Working' : finished ? 'Done' : 'Not finished'}
      </span>
    </button>
  );
}
