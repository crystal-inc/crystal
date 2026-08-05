import { useRef, useState } from 'react';
import { generateId } from '@repo/shared';
import { ChatAdd } from '@repo/ui-kit/icons';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { useDeferredAutoFocus, useDraftEditor } from '@repo/ui-kit/hooks';
import { Layers } from '@/features/editor/ui/layers';
import { AppShell } from '@/shared/app-shell';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { usePrimaryNav } from './PrimaryNavContext';
import { PANEL_NAV_VIEWS } from './sidebarViews';

/** How many tasks the list shows before the "Show more" affordance appears. */
const COLLAPSED_TASK_COUNT = 5;

interface Chat {
  id: string;
  title: string;
}

/**
 * Default left-panel view: workspace actions, the task list, and the layer
 * tree. The task list is local, in-memory placeholder state until chats get a
 * persistence seam of their own.
 *
 * Every row here speaks the `content` menu emphasis rather than the shell's
 * `chrome` one, so the actions and tasks match the layer rows they sit above
 * instead of introducing a second type scale and a second grey in one column.
 */
export function SidebarHomeView() {
  const { setView } = usePrimaryNav();
  const layersScrollContainerRef = useRef<HTMLDivElement>(null);
  const [chats, setChats] = useState<ReadonlyArray<Chat>>([]);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [showAllChats, setShowAllChats] = useState(false);
  const visibleChats = showAllChats
    ? chats
    : chats.slice(0, COLLAPSED_TASK_COUNT);

  const createChat = () => {
    const id = `chat-${generateId()}`;
    setChats((current) => [{ id, title: 'Untitled chat' }, ...current]);
    setSelectedChatId(id);
  };

  const duplicateChat = (chatId: string) => {
    setChats((current) => {
      const index = current.findIndex((chat) => chat.id === chatId);
      if (index === -1) return current;
      const copy = { ...current[index]!, id: `chat-${generateId()}` };
      return [
        ...current.slice(0, index + 1),
        copy,
        ...current.slice(index + 1),
      ];
    });
  };

  const renameChat = (chatId: string, title: string) => {
    const next = title.trim();
    if (!next) return;
    setChats((current) =>
      current.map((chat) =>
        chat.id === chatId ? { ...chat, title: next } : chat,
      ),
    );
  };

  const removeChat = (chatId: string) => {
    setChats((current) => current.filter((chat) => chat.id !== chatId));
    setSelectedChatId((current) => (current === chatId ? null : current));
    setEditingChatId((current) => (current === chatId ? null : current));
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
            <AppShell.Menu.Button emphasis='content' onClick={createChat}>
              <ChatAdd aria-hidden='true' strokeWidth={1.5} />
              <span className='truncate'>New chat</span>
            </AppShell.Menu.Button>
            {PANEL_NAV_VIEWS.map(({ key, label, Icon }) => (
              <AppShell.Menu.Button
                key={key}
                emphasis='content'
                onClick={() => setView(key)}
              >
                <Icon aria-hidden='true' strokeWidth={1.5} />
                <span className='truncate'>{label}</span>
              </AppShell.Menu.Button>
            ))}
          </AppShell.Menu.Nav>

          {/* The `+` is the empty state: an idle section says what it is and
              how to fill it in one row, with no placeholder sentence to read
              past once there ARE tasks. */}
          <AppShell.Menu.SectionLabel
            role='heading'
            aria-level={2}
            empty={visibleChats.length === 0}
            action={<SectionAddButton label='New task' onClick={createChat} />}
          >
            Tasks
          </AppShell.Menu.SectionLabel>

          {visibleChats.length > 0 && (
            <div className='flex flex-col gap-0.5 px-1'>
              {/* The menu stays mounted and only its CHILD swaps for the
                  rename input. Unmounting the menu instead makes its
                  focus-return land on whatever is left, which blurs the
                  freshly-focused input and drops straight back out of edit
                  mode. */}
              {visibleChats.map((chat) => (
                <RenameDuplicateDeleteMenu
                  key={chat.id}
                  onRename={() => setEditingChatId(chat.id)}
                  onDuplicate={() => duplicateChat(chat.id)}
                  onDelete={() => removeChat(chat.id)}
                >
                  {chat.id === editingChatId ? (
                    <TaskNameInput
                      title={chat.title}
                      onRename={(title) => renameChat(chat.id, title)}
                      onFinish={() => setEditingChatId(null)}
                    />
                  ) : (
                    <AppShell.Menu.Button
                      emphasis='content'
                      pressed={chat.id === selectedChatId}
                      onClick={() => setSelectedChatId(chat.id)}
                      onDoubleClick={() => setEditingChatId(chat.id)}
                    >
                      <span className='truncate'>{chat.title}</span>
                    </AppShell.Menu.Button>
                  )}
                </RenameDuplicateDeleteMenu>
              ))}

              {chats.length > COLLAPSED_TASK_COUNT && (
                <AppShell.Menu.Button
                  emphasis='content'
                  onClick={() => setShowAllChats((current) => !current)}
                  className='text-foreground-muted'
                >
                  {showAllChats ? 'Show less' : 'Show more'}
                </AppShell.Menu.Button>
              )}
            </div>
          )}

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
          <div className='pb-4'>
            <Layers.Tree />
          </div>
        </ScrollArea>
      </div>
    </Layers.Provider>
  );
}

/** Inline rename for a task row — same draft/commit/cancel contract as the
 *  page tab's rename, so both lists behave identically under Enter / Escape /
 *  blur. */
function TaskNameInput({
  title,
  onRename,
  onFinish,
}: {
  title: string;
  onRename: (next: string) => void;
  onFinish: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: title,
    onCommit: onRename,
  });
  const focusRef = useDeferredAutoFocus<HTMLInputElement>();

  return (
    <div className='h-7 w-full'>
      <input
        ref={focusRef}
        type='text'
        aria-label='Task name'
        {...bindings}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        className='h-full w-full rounded-[10px] bg-app-control-hover px-2 text-section-label font-normal text-foreground outline-none'
      />
    </div>
  );
}
