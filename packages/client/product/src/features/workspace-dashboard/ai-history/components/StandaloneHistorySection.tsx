import { AppShell } from '@/shared/app-shell';
import { HistoryRow } from './HistoryRow';

export function StandaloneHistorySection({
  chats,
}: {
  chats: readonly string[];
}) {
  return (
    <section aria-labelledby='standalone-history-heading'>
      <AppShell.Menu.SectionHeader
        id='standalone-history-heading'
        role='heading'
        aria-level={3}
      >
        Chats
      </AppShell.Menu.SectionHeader>
      <AppShell.Menu.List aria-label='Standalone chats' className='mt-1'>
        {chats.map((title) => (
          <li key={title}>
            <HistoryRow title={title} />
          </li>
        ))}
      </AppShell.Menu.List>
    </section>
  );
}
