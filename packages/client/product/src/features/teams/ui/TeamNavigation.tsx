import type { TeamId } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { cn } from '@repo/ui-kit/utils/cn';

export function TeamNavigation({
  teamId,
  section,
  canManage = false,
  local = false,
}: {
  teamId: TeamId;
  section: string;
  canManage?: boolean;
  local?: boolean;
}) {
  const { navigate } = useNavigation();
  const entries = local
    ? [
        ['projects', 'Projects'],
        ['general', 'Team settings'],
      ]
    : [
        ['projects', 'Projects'],
        ['members', 'Members'],
        ...(canManage ? [['invitations', 'Invitations']] : []),
        ['general', 'Team settings'],
      ];
  return (
    <nav
      aria-label='Team navigation'
      className='flex flex-wrap gap-1 border-b border-border'
    >
      {entries.map(([value, label]) => (
        <button
          key={value}
          type='button'
          aria-current={section === value ? 'page' : undefined}
          onClick={() =>
            navigate(
              value === 'projects'
                ? { screen: 'team', teamId }
                : { screen: 'team-settings', teamId, section: value! },
            )
          }
          className={cn(
            'relative px-3 py-3 text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
            section === value
              ? 'font-semibold text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-foreground'
              : 'text-foreground-muted hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
