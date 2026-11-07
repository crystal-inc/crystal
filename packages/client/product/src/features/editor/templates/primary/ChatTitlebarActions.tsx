import { ChatAdd } from '@repo/ui-kit/icons';
import { AppShell } from '@/shared/app-shell';
import { TaskHistory } from './TaskHistory';
import { useWorkSpace } from './WorkSpaceContext';
import {
  TOP_BAR_SEPARATOR_CLASS_NAME,
  TOP_BAR_TEXT_BUTTON_CLASS_NAME,
} from './topBarStyles';

export function ChatTitlebarActions({
  closePanelLabel,
}: {
  closePanelLabel: string;
}) {
  const { canCreateChat, newChat } = useWorkSpace();
  return (
    <div
      role='group'
      aria-label='Chat controls'
      className='flex shrink-0 items-center rounded-[12px] bg-app-surface px-0.5 [box-shadow:var(--app-contour-shadow)] dark:rounded-[9px] dark:bg-app-control dark:[box-shadow:none] dark:[&>button]:rounded-[9px]'
    >
      <button
        type='button'
        disabled={!canCreateChat}
        onClick={() => newChat()}
        className={`${TOP_BAR_TEXT_BUTTON_CLASS_NAME} gap-1.5 disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <ChatAdd aria-hidden='true' size={16} strokeWidth={1.5} />
        <span>New chat</span>
      </button>
      <TaskHistory />
      <div
        aria-hidden='true'
        className={`ml-0.5 mr-0.5 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
      />
      <AppShell.PanelToggle
        side='left'
        surface='plain'
        expandedLabel={closePanelLabel}
      />
    </div>
  );
}
