import { AppShell } from '@/shared/app-shell';
import type { PlaceholderNavigationItem } from './navigationItems';

export function PlaceholderNavigationButton({
  item,
}: {
  item: PlaceholderNavigationItem;
}) {
  const Icon = item.icon;

  return (
    <AppShell.Menu.Button>
      <Icon aria-hidden='true' strokeWidth={1.5} />
      <span>{item.label}</span>
    </AppShell.Menu.Button>
  );
}
