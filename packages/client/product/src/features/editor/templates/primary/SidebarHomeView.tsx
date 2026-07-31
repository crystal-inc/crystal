import { useRef, useState } from 'react';
import { generateId } from '@repo/shared';
import { ChatAdd, Store } from '@repo/ui-kit/icons';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Layers } from '@/features/editor/ui/layers';
import { AppShell } from '@/shared/app-shell';
import { usePrimaryNav } from './PrimaryNavContext';

/** How many tasks the list shows before the "Show more" affordance appears. */
const COLLAPSED_TASK_COUNT = 5;

/**
 * Default left-panel view: workspace actions, the task list, and the layer
 * tree. The task list is local, in-memory placeholder state until chats get a
 * persistence seam of their own.
 */
export function SidebarHomeView() {
  const { setView } = usePrimaryNav();
  const layersScrollContainerRef = useRef<HTMLDivElement>(null);
  const [chats, setChats] = useState<
    ReadonlyArray<{ id: string; title: string }>
  >([]);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [showAllChats, setShowAllChats] = useState(false);
  const visibleChats = showAllChats
    ? chats
    : chats.slice(0, COLLAPSED_TASK_COUNT);

  const createChat = () => {
    const id = `chat-${generateId()}`;
    setChats((current) => [{ id, title: 'Untitled chat' }, ...current]);
    setSelectedChatId(id);
  };

  return (
    <Layers.Provider scrollContainerRef={layersScrollContainerRef}>
      {/* Only the layer tree scrolls. The actions and the task list are a fixed
          header above it, so scrolling a deep tree never pushes them out of
          reach — and the tree keeps the full remaining height to itself. */}
      <div className='flex min-h-0 flex-1 flex-col'>
        <div className='shrink-0'>
          <AppShell.Menu.Nav
            aria-label='Workspace actions'
            inset='compact'
            className='pb-1'
          >
            <AppShell.Menu.Button onClick={createChat}>
              <ChatAdd aria-hidden='true' strokeWidth={1.5} />
              <span className='truncate'>New chat</span>
            </AppShell.Menu.Button>
            <AppShell.Menu.Button onClick={() => setView('assets')}>
              <Store aria-hidden='true' strokeWidth={1.5} />
              <span className='truncate'>Marketplace</span>
            </AppShell.Menu.Button>
          </AppShell.Menu.Nav>

          <AppShell.Menu.SectionLabel role='heading' aria-level={2}>
            Tasks
          </AppShell.Menu.SectionLabel>
          <div className='flex flex-col gap-0.5 px-1'>
            {visibleChats.length === 0 ? (
              <p className='px-2 py-1 text-section-label font-normal leading-4 text-foreground-muted'>
                No tasks yet
              </p>
            ) : (
              visibleChats.map((chat) => {
                const active = chat.id === selectedChatId;

                return (
                  <AppShell.Menu.Button
                    key={chat.id}
                    pressed={active}
                    onClick={() => setSelectedChatId(chat.id)}
                  >
                    <span className='truncate'>{chat.title}</span>
                  </AppShell.Menu.Button>
                );
              })
            )}

            {chats.length > COLLAPSED_TASK_COUNT && (
              <AppShell.Menu.Button
                onClick={() => setShowAllChats((current) => !current)}
                className='text-foreground-muted'
              >
                {showAllChats ? 'Show less' : 'Show more'}
              </AppShell.Menu.Button>
            )}
          </div>

          <AppShell.Menu.SectionLabel
            id='sidebar-layers-heading'
            role='heading'
            aria-level={2}
          >
            Layers
          </AppShell.Menu.SectionLabel>
        </div>

        <ScrollArea
          ref={layersScrollContainerRef}
          role='region'
          aria-labelledby='sidebar-layers-heading'
          className='min-h-0 flex-1'
        >
          {/* The sidebar runs its rows one tier larger than the layers
              compound's own default. TODO: replace this descendant override
              with a size prop on `Layers.Tree` once a second caller needs it. */}
          <div className='pb-4 [&_.text-label]:!text-section-label'>
            <Layers.Tree />
          </div>
        </ScrollArea>
      </div>
    </Layers.Provider>
  );
}
