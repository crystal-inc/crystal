import { useRef, useState, type ComponentType } from 'react';
import { generateId } from '@repo/shared';
import { ChatAdd, Store, type IconProps } from '@repo/ui-kit/icons';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Layers } from '@/features/editor/ui/layers';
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
          <nav
            aria-label='Workspace actions'
            className='flex flex-col gap-0.5 px-1 pb-1'
          >
            <SidebarAction
              Icon={ChatAdd}
              label='New chat'
              onClick={createChat}
            />
            <SidebarAction
              Icon={Store}
              label='Marketplace'
              onClick={() => setView('assets')}
            />
          </nav>

          <SidebarSectionLabel>Tasks</SidebarSectionLabel>
          <div className='flex flex-col gap-0.5 px-1'>
            {visibleChats.length === 0 ? (
              <p className='px-2 py-1 text-section-label font-normal leading-4 text-foreground-muted'>
                No tasks yet
              </p>
            ) : (
              visibleChats.map((chat) => {
                const active = chat.id === selectedChatId;

                return (
                  <button
                    key={chat.id}
                    type='button'
                    onClick={() => setSelectedChatId(chat.id)}
                    className={`flex h-[30px] min-w-0 items-center rounded-[10px] px-2 text-left text-section-label font-normal leading-[1.3] transition-[color,background-color] ${
                      active
                        ? 'bg-editor-control-hover text-foreground'
                        : 'text-foreground-secondary hover:bg-editor-row-hover hover:text-foreground'
                    }`}
                  >
                    <span className='truncate'>{chat.title}</span>
                  </button>
                );
              })
            )}

            {chats.length > COLLAPSED_TASK_COUNT && (
              <button
                type='button'
                onClick={() => setShowAllChats((current) => !current)}
                className='h-[30px] rounded-[10px] px-2 text-left text-section-label font-normal text-foreground-muted transition-colors hover:text-foreground-secondary'
              >
                {showAllChats ? 'Show less' : 'Show more'}
              </button>
            )}
          </div>

          <SidebarSectionLabel>Layers</SidebarSectionLabel>
        </div>

        <ScrollArea ref={layersScrollContainerRef} className='min-h-0 flex-1'>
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

function SidebarAction({
  Icon,
  label,
  onClick,
}: {
  Icon: ComponentType<IconProps>;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type='button'
      onClick={onClick}
      className='flex h-[32px] items-center gap-2.5 rounded-[10px] px-2 text-left text-section-label font-normal text-foreground-secondary transition-[color,background-color] hover:bg-editor-control-hover hover:text-foreground'
    >
      <Icon
        aria-hidden='true'
        className='shrink-0'
        size={16}
        strokeWidth={1.5}
      />
      <span className='truncate'>{label}</span>
    </button>
  );
}

function SidebarSectionLabel({
  children,
  className = '',
}: {
  children: string;
  className?: string;
}) {
  return (
    <div
      className={`px-2 pb-2 pt-4 text-section-label font-normal leading-[1.3] text-editor-label-muted ${className}`}
    >
      {children}
    </div>
  );
}
