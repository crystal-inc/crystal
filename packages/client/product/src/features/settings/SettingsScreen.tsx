import { AnalyticsPrivacySettings } from './AnalyticsPrivacySettings';
import { LocalAccountSettings } from './LocalAccountSettings';
import {
  useDeviceAgentAvailable,
  useProductCapability,
} from '@/features/product-access/useProductAccess';
import { ProfileScreen } from '@/features/profile';
import { useNavigation } from '@/navigation/RouterProvider';
import type { SettingsSection, SettingsReturnRoute } from '@/navigation/routes';
import {
  AppShell,
  APP_NAVIGATION_SIDEBAR_WIDTH,
  DASHBOARD_BAR_HEIGHT,
  TRAFFIC_LIGHT_RESERVE,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';
import { SidebarAppShell } from '@/shared/app-shell/layouts/SidebarAppShell';
import { CrystalMark } from '@/shared/components/CrystalMark';
import { SettingsSidebar } from './SettingsSidebar';
import { AppearanceSettings } from './AppearanceSettings';
import { AccountSettings } from './AccountSettings';
import { AgentsSettings } from './AgentsSettings';

const TITLES: Record<SettingsSection, string> = {
  profile: 'Profile',
  appearance: 'Appearance',
  agents: 'Agents',
};

export function SettingsScreen({
  section,
  returnTo,
}: {
  section: SettingsSection;
  returnTo?: SettingsReturnRoute;
}) {
  const { navigate } = useNavigation();
  const cloud = useProductCapability('cloud-account');
  const agents = useDeviceAgentAvailable();
  return (
    <SidebarAppShell
      label='Settings'
      sidebar={<SettingsSidebar section={section} returnTo={returnTo} />}
      titlebar={
        <AppShell.TopBar
          aria-label='Settings titlebar'
          height={DASHBOARD_BAR_HEIGHT}
        >
          <div
            className='pointer-events-auto absolute flex items-center'
            style={{ left: TRAFFIC_LIGHT_RESERVE }}
          >
            <AppShell.BackButton
              onClick={() => navigate(returnTo ?? { screen: 'dashboard' })}
            />
          </div>
          <div
            className='flex select-none items-center gap-2'
            style={{
              paddingLeft: APP_NAVIGATION_SIDEBAR_WIDTH + WORK_SURFACE_GUTTER,
            }}
          >
            <CrystalMark
              solid
              className='size-[18px] shrink-0 text-foreground'
            />
            <span className='text-title font-semibold tracking-[-0.01em] text-foreground'>
              Crystal
            </span>
          </div>
        </AppShell.TopBar>
      }
    >
      <section
        className='min-h-0 flex-1 overflow-y-auto px-6 py-6'
        aria-label={TITLES[section]}
      >
        <div className='mx-auto flex w-full max-w-[720px] flex-col gap-6'>
          <h1 className='text-title font-medium text-foreground'>
            {TITLES[section]}
          </h1>
          {section === 'profile' ? (
            <div className='flex flex-col gap-10'>
              <div className='flex flex-col gap-4'>
                {cloud ? (
                  <ProfileScreen />
                ) : (
                  <p>Your files are stored on this device.</p>
                )}
              </div>
              {cloud ? <AccountSettings /> : <LocalAccountSettings />}
              <AnalyticsPrivacySettings />
            </div>
          ) : null}
          {section === 'appearance' ? <AppearanceSettings /> : null}
          {section === 'agents' && agents ? <AgentsSettings /> : null}
        </div>
      </section>
    </SidebarAppShell>
  );
}
