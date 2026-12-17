import { useOptionalProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthServices } from '../core/authServices';
import { useProductCapability } from '@/features/product-access/useProductAccess';
import type { Profile } from '@repo/api-contracts';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import { ChevronDown, LogOut, Settings2 } from '@repo/ui-kit/icons';
import { OverflowFadeText } from '@repo/ui-kit/layout/OverflowFadeText';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import { SETTINGS_SHORTCUT } from '@/features/settings/useSettingsShortcut';
import { useSession } from '../core/hooks/useSession';
import { useAuthActions } from '../mutations/useAuthActions';
import { useProfileData } from '@/features/profile/queries/useProfile';
import { Avatar } from '@/features/profile/avatar/Avatar';
import { sidebarAccountControl } from './sidebarAccountControl';

const sidebarMenuTrigger = `${sidebarAccountControl} w-full px-2 text-left aria-expanded:bg-[var(--dashboard-hover,var(--app-control-bg))]`;

/**
 * Who is signed in, and the two things they can do about it: open settings or sign out.
 *
 * "Sign out" does not navigate. Ending the session is what switches the product out for the
 * sign-in screen, at the address the visitor is already on; a navigation here as well would put
 * a second history entry on the stack for one click.
 */
/** `sidebar` is a dashboard sidebar's foot: a 24px avatar and the name, no disclosure glyph. */
export type AccountMenuAppearance = 'menu' | 'sidebar';

export function AccountMenu({
  compact = false,
  appearance = 'menu',
}: {
  compact?: boolean;
  appearance?: AccountMenuAppearance;
}) {
  const session = useSession();
  const cloud = useProductCapability('cloud-account');
  const identity = useOptionalProductRuntimeContext();
  if (identity?.kind === 'local-library')
    return <OfflineAccountMenu compact={compact} appearance={appearance} />;
  if (session.status !== 'authenticated') return null;
  return cloud ? (
    <ProfileAccountMenu
      email={session.principal.email}
      compact={compact}
      appearance={appearance}
    />
  ) : (
    <SignedInAccountMenu
      email={session.principal.email}
      compact={compact}
      appearance={appearance}
    />
  );
}

function ProfileAccountMenu({
  email,
  compact,
  appearance,
}: {
  email: string;
  compact: boolean;
  appearance: AccountMenuAppearance;
}) {
  const { data: profile } = useProfileData();
  return (
    <SignedInAccountMenu
      email={email}
      compact={compact}
      profile={profile}
      appearance={appearance}
    />
  );
}

function SignedInAccountMenu({
  email,
  compact,
  profile,
  appearance = 'menu',
}: {
  email: string;
  compact: boolean;
  profile?: Profile;
  appearance?: AccountMenuAppearance;
}) {
  const sidebar = appearance === 'sidebar';
  const openSettings = useOpenSettings();
  const { signOut } = useAuthActions();
  const name = profile?.displayName || email;

  return (
    <ContextMenu appearance='toolbar'>
      <ContextMenu.ButtonTrigger
        label='Account menu'
        className={
          sidebar
            ? `${sidebarMenuTrigger} gap-3`
            : `flex items-center gap-2 rounded-lg text-left transition-colors hover:bg-app-control aria-expanded:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 ${compact ? 'size-[30px] justify-center' : 'h-9 w-full px-2'}`
        }
      >
        <Avatar
          profile={profile ?? { email, displayName: name, avatarUrl: null }}
          size={sidebar ? 24 : compact ? 22 : 26}
          className={compact ? '[--avatar-color-1:#c9363b]' : undefined}
          alt='Account picture'
        />
        {sidebar ? (
          <>
            <OverflowFadeText
              className='min-w-0 flex-1 text-[13px] leading-5 text-[var(--dashboard-text-secondary,var(--foreground))]'
              {...REPLAY_PRIVATE}
            >
              {name}
            </OverflowFadeText>
            <Settings2
              aria-hidden='true'
              size={16}
              strokeWidth={1.5}
              className='shrink-0 text-[var(--dashboard-text-tertiary)]'
            />
          </>
        ) : !compact ? (
          <>
            <span
              className='min-w-0 flex-1 truncate text-label font-medium text-foreground'
              {...REPLAY_PRIVATE}
            >
              {name}
            </span>
            <ChevronDown
              aria-hidden='true'
              className='size-3 shrink-0 text-foreground-muted'
            />
          </>
        ) : null}
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content
        className='w-60 max-w-[calc(100vw-16px)]'
        matchTriggerWidth={sidebar}
      >
        {/* The menu adds 4px above, the row gap and separator add 6px below. */}
        <div className='flex items-center gap-3 px-3 pt-3 pb-2.5'>
          <Avatar
            profile={profile ?? { email, displayName: name, avatarUrl: null }}
            size={36}
            alt='Account picture'
          />
          <div className='min-w-0 flex-1' {...REPLAY_PRIVATE}>
            <p className='text-label leading-4 font-medium text-foreground'>
              <OverflowFadeText>{name}</OverflowFadeText>
            </p>
            <Tooltip text={email}>
              <p className='mt-1 text-caption leading-4 text-foreground-muted'>
                <OverflowFadeText>{email}</OverflowFadeText>
              </p>
            </Tooltip>
          </div>
        </div>
        <ContextMenu.Separator />
        <ContextMenu.Item
          onSelect={openSettings}
          icon={<Settings2 />}
          shortcut={
            <MenuShortcutBadge keys={['ctrl', SETTINGS_SHORTCUT.key]} />
          }
        >
          Settings
        </ContextMenu.Item>
        {/* The result is not shown: the session is dropped on this device whether or not the
            server heard, and the menu is gone with the product the moment it is. */}
        <ContextMenu.Item onSelect={() => void signOut()} icon={<LogOut />}>
          Sign out
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}

function OfflineAccountMenu({
  compact,
  appearance,
}: {
  compact: boolean;
  appearance: AccountMenuAppearance;
}) {
  const { navigate } = useNavigation();
  const { session } = useAuthServices();
  const { signOut } = useAuthActions();
  return (
    <ContextMenu appearance='toolbar'>
      <ContextMenu.ButtonTrigger
        label='Account menu'
        className={
          appearance === 'sidebar'
            ? sidebarMenuTrigger
            : compact
              ? 'size-[30px]'
              : 'h-9 w-full px-2 text-left'
        }
      >
        Local files
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        <ContextMenu.Item
          onSelect={() => {
            session.invalidate();
            navigate({ screen: 'sign-in' });
          }}
        >
          Sign in
        </ContextMenu.Item>
        <ContextMenu.Item onSelect={() => void signOut()} icon={<LogOut />}>
          Sign out
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
