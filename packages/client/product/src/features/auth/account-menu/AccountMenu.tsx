import { useOptionalProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthServices } from '../core/authServices';
import { useProductCapability } from '@/features/product-access/useProductAccess';
import type { Profile } from '@repo/api-contracts';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import {
  ArrowSeparateVertical,
  ChevronDown,
  LogOut,
  Settings2,
  User,
} from '@repo/ui-kit/icons';
import { CrystalMark } from '@/shared/components/CrystalMark';
import { OverflowFadeText } from '@repo/ui-kit/layout/OverflowFadeText';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import { SETTINGS_SHORTCUT } from '@/features/settings/useSettingsShortcut';
import { useSession } from '../core/hooks/useSession';
import { useAuthActions } from '../mutations/useAuthActions';
import { useProfileData } from '@/features/profile/queries/useProfile';
import { Avatar } from '@/features/profile/avatar/Avatar';
import { cn } from '@repo/ui-kit/utils/cn';
import { SIDEBAR_ROW_CLASS_NAME } from '@/shared/app-shell/sidebar/rowStyles';

/** A row like the sidebar's others. */
const SIDEBAR_TRIGGER_CLASS = cn(
  SIDEBAR_ROW_CLASS_NAME,
  'overflow-hidden aria-expanded:bg-[var(--editor-list-hover)]',
);

/**
 * `sidebar` is a sidebar's foot: a 20px avatar centred on the rows' icons and the name, no
 * disclosure glyph. `head` leads a sidebar: the Crystal mark and whose files these are.
 */
export type AccountMenuAppearance = 'menu' | 'sidebar' | 'head';

const MENU_TRIGGER_CLASS =
  'flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-app-control aria-expanded:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** Taller than the rows it stands over; its mark is centred on their icons, its name on their labels. */
const HEAD_TRIGGER_CLASS = cn(
  SIDEBAR_TRIGGER_CLASS,
  'h-10 gap-[5px] pl-[5px] font-medium',
);

function HeadLabel({ children }: { children: string }) {
  return (
    <>
      <CrystalMark
        width={22}
        height={22}
        className='shrink-0 text-foreground'
      />
      <OverflowFadeText className='min-w-0 flex-1' {...REPLAY_PRIVATE}>
        {children}
      </OverflowFadeText>
      <ArrowSeparateVertical
        aria-hidden='true'
        size={14}
        strokeWidth={1.5}
        className='shrink-0 text-app-label-muted'
      />
    </>
  );
}

/**
 * Who is signed in, and what they can do about it: open settings and sign out.
 *
 * "Sign out" does not navigate. Ending the session is what switches the product out for the
 * sign-in screen, at the address the visitor is already on; a navigation here as well would put
 * a second history entry on the stack for one click.
 */
export function AccountMenu({
  compact = false,
  appearance = 'menu',
}: {
  /** The sidebar is folded, so its row shows the avatar alone and the menu says whose it is. */
  compact?: boolean;
  appearance?: AccountMenuAppearance;
}) {
  const session = useSession();
  const cloud = useProductCapability('cloud-account');
  const identity = useOptionalProductRuntimeContext();
  if (identity?.kind === 'local-library')
    return <OfflineAccountMenu appearance={appearance} />;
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
  const head = appearance === 'head';
  const openSettings = useOpenSettings();
  const { signOut } = useAuthActions();
  const name = profile?.displayName || email;

  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='Account menu'
        className={
          head
            ? HEAD_TRIGGER_CLASS
            : sidebar
              ? cn(SIDEBAR_TRIGGER_CLASS, 'gap-1.5 pl-1.5')
              : MENU_TRIGGER_CLASS
        }
      >
        {head ? (
          <HeadLabel>{name}</HeadLabel>
        ) : (
          <Avatar
            profile={profile ?? { email, displayName: name, avatarUrl: null }}
            size={sidebar ? 20 : 26}
            quiet={sidebar}
            alt='Account picture'
          />
        )}
        {head ? null : sidebar ? (
          <OverflowFadeText className='min-w-0 flex-1' {...REPLAY_PRIVATE}>
            {name}
          </OverflowFadeText>
        ) : (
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
        )}
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content
        className='w-60 max-w-[calc(100vw-16px)]'
        matchTriggerWidth={(sidebar && !compact) || head}
      >
        <AccountIdentity
          name={compact ? profile?.displayName : undefined}
          email={compact || profile?.displayName ? email : undefined}
        />
        <ContextMenu.Item
          onSelect={openSettings}
          icon={<Settings2 strokeWidth={1.5} />}
          shortcut={
            <MenuShortcutBadge keys={['ctrl', SETTINGS_SHORTCUT.key]} />
          }
        >
          Settings
        </ContextMenu.Item>
        {/* The result is not shown: the session is dropped on this device whether or not the
            server heard, and the menu is gone with the product the moment it is. */}
        <ContextMenu.Item
          onSelect={() => void signOut()}
          icon={<LogOut strokeWidth={1.5} />}
        >
          Sign out
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}

/** Who is signed in, as far as the trigger the menu opens from does not say it already. */
function AccountIdentity({
  name,
  email,
}: {
  name?: string | null;
  email?: string;
}) {
  if (!name && !email) return null;
  return (
    <>
      <div
        className='px-2 pt-1.5 pb-1 text-control leading-4'
        {...REPLAY_PRIVATE}
      >
        {name ? (
          <p className='mb-0.5 font-medium text-foreground'>
            <OverflowFadeText>{name}</OverflowFadeText>
          </p>
        ) : null}
        {email ? (
          <Tooltip text={email}>
            <p className='text-app-label-muted'>
              <OverflowFadeText>{email}</OverflowFadeText>
            </p>
          </Tooltip>
        ) : null}
      </div>
      <ContextMenu.Separator />
    </>
  );
}

function OfflineAccountMenu({
  appearance,
}: {
  appearance: AccountMenuAppearance;
}) {
  const { navigate } = useNavigation();
  const { session } = useAuthServices();
  const { signOut } = useAuthActions();
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='Account menu'
        className={
          appearance === 'head'
            ? HEAD_TRIGGER_CLASS
            : appearance === 'sidebar'
              ? cn(SIDEBAR_TRIGGER_CLASS, 'whitespace-nowrap')
              : MENU_TRIGGER_CLASS
        }
      >
        {appearance === 'sidebar' ? (
          <User
            aria-hidden='true'
            size={16}
            strokeWidth={1.5}
            className='shrink-0'
          />
        ) : null}
        {appearance === 'head' ? (
          <HeadLabel>Local files</HeadLabel>
        ) : (
          'Local files'
        )}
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
        <ContextMenu.Item
          onSelect={() => void signOut()}
          icon={<LogOut strokeWidth={1.5} />}
        >
          Sign out
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
