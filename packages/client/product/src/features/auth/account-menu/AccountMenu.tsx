import { ContextMenu } from '@repo/ui-kit/overlays';
import { ChevronDown, LogOut, Settings2 } from '@repo/ui-kit/icons';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import { SETTINGS_SHORTCUT } from '@/features/settings/useSettingsShortcut';
import { useSession } from '../core/hooks/useSession';
import { useAuthActions } from '../mutations/useAuthActions';
import { useProfileData } from '@/features/profile/queries/useProfile';
import { Avatar } from '@/features/profile/avatar/Avatar';

/**
 * Who is signed in, and the two things they can do about it: open settings or sign out.
 *
 * "Sign out" does not navigate. Ending the session is what switches the product out for the
 * sign-in screen, at the address the visitor is already on; a navigation here as well would put
 * a second history entry on the stack for one click.
 */
export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const session = useSession();
  if (session.status !== 'authenticated') return null;
  return (
    <SignedInAccountMenu email={session.principal.email} compact={compact} />
  );
}

function SignedInAccountMenu({
  email,
  compact,
}: {
  email: string;
  compact: boolean;
}) {
  const openSettings = useOpenSettings();
  const { signOut } = useAuthActions();
  const { data: profile } = useProfileData();
  const name = profile?.displayName || email;

  return (
    <ContextMenu appearance='toolbar'>
      <ContextMenu.ButtonTrigger
        label='Account menu'
        className={`flex items-center gap-2 rounded-lg text-left transition-colors hover:bg-app-control aria-expanded:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 ${compact ? 'size-[30px] justify-center' : 'h-9 w-full px-2'}`}
      >
        <Avatar
          profile={profile ?? { email, displayName: name, avatarUrl: null }}
          size={compact ? 22 : 26}
          alt='Account picture'
        />
        {!compact ? (
          <>
            <span className='min-w-0 flex-1 truncate text-label font-medium text-foreground'>
              {name}
            </span>
            <ChevronDown
              aria-hidden='true'
              className='size-3 shrink-0 text-foreground-muted'
            />
          </>
        ) : null}
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content className='w-60 max-w-[calc(100vw-16px)]'>
        <div className='flex items-center gap-3 px-3 pt-2 pb-3'>
          <Avatar
            profile={profile ?? { email, displayName: name, avatarUrl: null }}
            size={36}
            alt='Account picture'
          />
          <div className='min-w-0 flex-1'>
            <p className='truncate text-title font-medium text-foreground'>
              {name}
            </p>
            <p
              title={email}
              className='mt-1 truncate text-label text-foreground-muted'
            >
              {email}
            </p>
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
