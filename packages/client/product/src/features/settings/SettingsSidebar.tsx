import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { useNavigation } from '@/navigation/RouterProvider';
import type { SettingsSection, SettingsReturnRoute } from '@/navigation/routes';
import { APP_NAVIGATION_SIDEBAR_WIDTH } from '@/shared/app-shell';
import { useThemePreference } from '@/shared/hooks/useThemePreference';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { cn } from '@repo/ui-kit/utils/cn';
import { getClientHost } from '@/platform';

const GROUPS: readonly {
  label: string;
  items: readonly { section: SettingsSection; label: string }[];
}[] = [
  {
    label: 'Personal',
    items: [{ section: 'profile', label: 'Profile' }],
  },
  {
    label: 'Application',
    items: [
      { section: 'appearance', label: 'Appearance' },
      { section: 'agents', label: 'Agents' },
    ],
  },
];

export function SettingsSidebar({
  section,
  returnTo,
}: {
  section: SettingsSection;
  returnTo?: SettingsReturnRoute;
}) {
  const { navigate } = useNavigation();
  const localAi = getClientHost().localAi;
  const canConnectAgents =
    !!localAi?.prepareProvider && !!localAi.connectProvider;
  return (
    <nav
      aria-label='Settings navigation'
      className='flex shrink-0 flex-col overflow-y-auto pb-3 pl-3 pr-1.5'
      style={{ width: APP_NAVIGATION_SIDEBAR_WIDTH }}
    >
      {GROUPS.map((group) => (
        <div key={group.label}>
          <div className='select-none px-2 pb-1 pt-3 text-caption font-semibold uppercase tracking-wide text-foreground-muted'>
            {group.label}
          </div>
          <div className='flex flex-col gap-0.5'>
            {group.items
              .filter((item) => item.section !== 'agents' || canConnectAgents)
              .map((item) => (
                <SettingsLink
                  key={item.section}
                  label={item.label}
                  active={section === item.section}
                  onClick={() =>
                    navigate({
                      screen: 'settings',
                      section: item.section,
                      returnTo,
                    })
                  }
                />
              ))}
          </div>
        </div>
      ))}
      <div className='mt-auto shrink-0 pb-1.5 pt-4'>
        <AccountMenu />
      </div>
    </nav>
  );
}

function SettingsLink({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick(): void;
}) {
  const { theme } = useThemePreference();
  return (
    <button
      type='button'
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center rounded-lg px-2 text-left text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
        active
          ? 'font-medium text-foreground'
          : 'font-[420] text-foreground-secondary hover:bg-app-control hover:text-foreground',
      )}
      style={
        active
          ? {
              backgroundColor: resolveWorkSurfaceColor(
                DEFAULT_WORK_SURFACE_COLOR,
                theme,
              ),
            }
          : undefined
      }
    >
      {label}
    </button>
  );
}
