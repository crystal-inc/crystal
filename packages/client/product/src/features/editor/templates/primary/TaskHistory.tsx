import { useState } from 'react';
import { Clock, Comment } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { TaskAgentWorkIndicator } from '@/features/agent/ui/TaskAgentWorkIndicator';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { AppShell } from '@/shared/app-shell';
import { useWorkSpace } from './WorkSpaceContext';

export function TaskHistory() {
  const document = useWorkspaceDoc();
  const { sessions, view, selectSession } = useWorkSpace();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const ordered = sessions.toSorted(
    (a, b) => Number(b.running) - Number(a.running),
  );

  return (
    <>
      <button
        type='button'
        title='Task history'
        aria-label='Task history'
        aria-haspopup='dialog'
        aria-expanded={anchor !== null}
        className='flex size-[30px] shrink-0 items-center justify-center rounded-[9px] text-foreground-secondary hover:bg-app-control-hover hover:text-foreground aria-expanded:bg-app-control-hover focus-visible:ring-2 focus-visible:ring-foreground/30'
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        <Clock aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
      {anchor ? (
        <Popover
          anchor={anchor}
          placement='bottom-end'
          gap={8}
          surface='bare'
          aria-label='Task history'
          onClose={() => setAnchor(null)}
        >
          <FloatingContainer
            radius={12}
            className='w-72 max-w-[calc(100vw-16px)] p-1'
          >
            <h3 className='px-3 pt-1 pb-1.5 text-section-label leading-4 font-medium text-foreground-secondary'>
              Tasks
            </h3>
            {ordered.length > 0 ? (
              <ScrollArea style={{ maxHeight: 4 * 28 + 3 * 2 }}>
                <div className='flex flex-col gap-0.5 px-1'>
                  {ordered.map((session) => (
                    <AppShell.Menu.Button
                      key={session.id}
                      emphasis='content'
                      pressed={
                        view.kind === 'chat' && view.sessionId === session.id
                      }
                      onClick={() => {
                        selectSession(session.id);
                        setAnchor(null);
                      }}
                    >
                      <Comment
                        aria-hidden='true'
                        size={12}
                        className='shrink-0 text-foreground-muted'
                      />
                      <span className='min-w-0 flex-1 truncate'>
                        {session.title}
                      </span>
                      <TaskAgentWorkIndicator
                        document={document}
                        sessionId={session.id}
                        running={session.running}
                      />
                    </AppShell.Menu.Button>
                  ))}
                </div>
              </ScrollArea>
            ) : (
              <p className='px-3 pb-2 text-section-label text-foreground-muted'>
                No tasks yet
              </p>
            )}
          </FloatingContainer>
        </Popover>
      ) : null}
    </>
  );
}
