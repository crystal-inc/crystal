import { AppShell } from '@/shared/app-shell';
import type { TeamId } from '@repo/workspace';

export function HistoryRow({
  teamId,
  title,
  selected = false,
}: {
  teamId: TeamId;
  title: string;
  selected?: boolean;
}) {
  return (
    <AppShell.Menu.Button pressed={selected}>
      <span className='min-w-0 flex-1 truncate'>{title}</span>
    </AppShell.Menu.Button>
  );
}
