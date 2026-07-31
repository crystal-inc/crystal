import { MessageCircle } from '@repo/ui-kit/icons';
import { AppShell } from '@/shared/app-shell';

export function HistoryRow({
  title,
  selected = false,
}: {
  title: string;
  selected?: boolean;
}) {
  return (
    <AppShell.Menu.Button pressed={selected}>
      <MessageCircle aria-hidden='true' strokeWidth={1.5} />
      <span className='min-w-0 flex-1 truncate'>{title}</span>
    </AppShell.Menu.Button>
  );
}
