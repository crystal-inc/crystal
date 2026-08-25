import { AppShell } from '@/shared/app-shell';
import { useNavigation } from '@/navigation/RouterProvider';
import type { AiHistoryChat } from '../types';

/**
 * Left padding that puts a chat's title on the same axis as its project's name.
 *
 * The project row spends this much before its own text — a folder glyph and the
 * gap after it — while a chat row has no glyph to spend it on. Without the
 * padding the two titles start 10px apart and the chat reads as a sibling of the
 * project rather than as something inside it.
 *
 * Padding, not margin: the margin is the group's own indent step and stays as it
 * is; this is the row reserving the width of a glyph it does not draw. It is
 * applied as a style because the shared menu item already sets `px-2` and its
 * class helper is clsx, not tailwind-merge, so a competing `pl-*` class would
 * leave the winner to stylesheet order rather than to intent.
 */
const CHAT_TITLE_INSET = 18;

export function HistoryRow({
  chat,
  selected = false,
}: {
  chat: AiHistoryChat;
  selected?: boolean;
}) {
  const { navigate } = useNavigation();

  if (!chat.workspaceAvailable) {
    return (
      <AppShell.Menu.Disabled title='This conversation workspace is unavailable'>
        <span
          className='min-w-0 flex-1 truncate'
          style={{ paddingLeft: CHAT_TITLE_INSET - 8 }}
        >
          {chat.title}
        </span>
      </AppShell.Menu.Disabled>
    );
  }

  return (
    <AppShell.Menu.Button
      pressed={selected}
      style={{ paddingLeft: CHAT_TITLE_INSET }}
      onClick={() =>
        navigate({
          screen: 'editor',
          workspaceId: chat.workspaceId,
          conversationId: chat.id,
        })
      }
    >
      <span className='min-w-0 flex-1 truncate'>{chat.title}</span>
    </AppShell.Menu.Button>
  );
}
