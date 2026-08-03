import type { MouseEvent } from 'react';
import { routeToPath } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';
import type { NavigationItem } from './navigationItems';

interface NavigationLinkProps {
  item: NavigationItem;
  active: boolean;
  onClick(event: MouseEvent<HTMLAnchorElement>): void;
}

export function NavigationLink({ item, active, onClick }: NavigationLinkProps) {
  const Icon = item.icon;

  return (
    <AppShell.Menu.Link
      href={routeToPath(item.route)}
      current={active}
      onClick={onClick}
    >
      <Icon aria-hidden='true' strokeWidth={1.5} />
      <span>{item.label}</span>
    </AppShell.Menu.Link>
  );
}
