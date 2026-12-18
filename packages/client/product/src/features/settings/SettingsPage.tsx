import { useCallback, type ReactNode } from 'react';
import { AnalyticsPrivacySettings } from './AnalyticsPrivacySettings';
import {
  LocalAccountDangerZone,
  LocalAccountSettings,
} from './LocalAccountSettings';
import {
  useDeviceAgentAvailable,
  useProductCapability,
} from '@/features/product-access/useProductAccess';
import { ProfileScreen } from '@/features/profile';
import { useNavigation } from '@/navigation/RouterProvider';
import type { SettingsSection, SettingsReturnRoute } from '@/navigation/routes';
import { DashboardBackButton } from '@/shared/app-shell/controls/DashboardBackButton';
import { AppearanceSettings } from './AppearanceSettings';
import { AccountDangerZone, AccountSettings } from './AccountSettings';
import { AgentsSettings } from './AgentsSettings';
import { McpSettings } from './McpSettings';
import { UserMcpServersSettings } from './UserMcpServersSettings';
import { SettingsSection as SettingsBlock } from './components/SettingsGroup';

/** The tray's bar in Settings: the way back, and the page's name. */
export function SettingsBar({ returnTo }: { returnTo?: SettingsReturnRoute }) {
  const { navigate } = useNavigation();
  return (
    <div className='flex h-12 shrink-0 items-end gap-2 px-4'>
      <DashboardBackButton
        onClick={() => navigate(returnTo ?? { screen: 'dashboard' })}
      />
      <h1 className='truncate text-[14px] font-semibold leading-8 tracking-[-0.01em] text-[var(--dashboard-text)]'>
        Settings
      </h1>
    </div>
  );
}

/**
 * Settings as ONE page in the dashboard's window: there are only a few blocks, so they stand one
 * under another. It is the window's content, not a window of its own: the dashboard keeps its
 * sidebar and only the tray changes. The route still names a section, and opening it scrolls
 * there.
 */
export function SettingsPage({ section }: { section: SettingsSection }) {
  const cloud = useProductCapability('cloud-account');
  const agents = useDeviceAgentAvailable();
  return (
    <SettingsColumn section={section}>
      <div className='flex flex-col gap-8' data-settings-section='profile'>
        {cloud ? <ProfileScreen /> : null}
        {cloud ? <AccountSettings /> : <LocalAccountSettings />}
      </div>
      <div data-settings-section='agents'>
        {/* One section for both ways an agent meets Crystal: inside it, and from its own app. */}
        <SettingsBlock title='Agents'>
          <div className='flex flex-col gap-8'>
            {agents ? <AgentsSettings /> : null}
            <McpSettings />
            {agents ? <UserMcpServersSettings /> : null}
          </div>
        </SettingsBlock>
      </div>
      <div data-settings-section='appearance'>
        <AppearanceSettings />
      </div>
      <div>
        <AnalyticsPrivacySettings />
      </div>
      <div>{cloud ? <AccountDangerZone /> : <LocalAccountDangerZone />}</div>
    </SettingsColumn>
  );
}

/** The page's scrolling column; the route's section is brought into view once per route. */
function SettingsColumn({
  section,
  children,
}: {
  section: SettingsSection;
  children: ReactNode;
}) {
  const reveal = useCallback(
    (column: HTMLElement | null) => {
      column
        ?.querySelector<HTMLElement>(`[data-settings-section="${section}"]`)
        ?.scrollIntoView?.({ block: 'start' });
    },
    [section],
  );
  return (
    <div className='min-h-0 flex-1 overflow-y-auto px-6 pb-10 pt-6'>
      <div
        ref={reveal}
        className='mx-auto flex w-full max-w-[720px] flex-col gap-12 [&>*]:scroll-mt-6'
      >
        {children}
      </div>
    </div>
  );
}
