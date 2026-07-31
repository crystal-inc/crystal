import { Plus } from '@repo/ui-kit/icons';
import type { TeamId } from '@repo/workspace';
import { AppShell } from '@/shared/app-shell';
import { HistoryRow } from './HistoryRow';

export function StandaloneHistorySection({
  teamId,
  chats,
}: {
  teamId: TeamId;
  chats: readonly string[];
}) {
  return (
    <AppShell.Menu.Section>
      <AppShell.Menu.Disclosure.Root defaultExpanded>
        <section aria-labelledby='standalone-history-heading'>
          <AppShell.Menu.SectionHeader
            id='standalone-history-heading'
            role='heading'
            aria-level={3}
          >
            <AppShell.Menu.Disclosure.Trigger>
              <span className='truncate text-section-label font-normal text-foreground'>
                Chats
              </span>
              <AppShell.Menu.Disclosure.Indicator />
              <Plus
                aria-hidden='true'
                size={14}
                className='pointer-events-none ml-auto shrink-0 text-foreground-subtle opacity-0 transition-opacity group-hover:opacity-100'
              />
            </AppShell.Menu.Disclosure.Trigger>
          </AppShell.Menu.SectionHeader>
          <AppShell.Menu.Disclosure.Content>
            <AppShell.Menu.Indent>
              <AppShell.Menu.List aria-label='Standalone chats'>
                {chats.map((title) => (
                  <li key={title}>
                    <HistoryRow teamId={teamId} title={title} />
                  </li>
                ))}
              </AppShell.Menu.List>
            </AppShell.Menu.Indent>
          </AppShell.Menu.Disclosure.Content>
        </section>
      </AppShell.Menu.Disclosure.Root>
    </AppShell.Menu.Section>
  );
}
