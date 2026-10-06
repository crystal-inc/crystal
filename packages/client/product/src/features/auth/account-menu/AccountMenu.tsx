import { ContextMenu } from '@repo/ui-kit/overlays';
import { useNavigation } from '@/navigation/RouterProvider';
import { useSession } from '../core/hooks/useSession';
import { useAuthActions } from '../mutations/useAuthActions';

/**
 * Who is signed in, and the two things they can do about it: open their profile or sign out.
 *
 * "Sign out" does not navigate. Ending the session is what switches the product out for the
 * sign-in screen, at the address the visitor is already on; a navigation here as well would put
 * a second history entry on the stack for one click.
 */
export function AccountMenu() {
  const session = useSession();
  const { navigate } = useNavigation();
  const { signOut } = useAuthActions();

  // Drawn only inside the auth boundary; this narrows the type rather than making a decision.
  if (session.status !== 'authenticated') return null;
  const { email } = session.principal;

  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='Account'
        className='flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
      >
        <span
          aria-hidden='true'
          className='flex size-[26px] shrink-0 select-none items-center justify-center rounded-full bg-app-control text-label font-semibold uppercase text-foreground'
        >
          {email.charAt(0)}
        </span>
        <span className='min-w-0 flex-1 truncate text-label font-medium text-foreground'>
          {email}
        </span>
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={() => navigate({ screen: 'profile' })}>
          Profile
        </ContextMenu.Item>
        <ContextMenu.Separator />
        {/* The result is not shown: the session is dropped on this device whether or not the
            server heard, and the menu is gone with the product the moment it is. */}
        <ContextMenu.Item onSelect={() => void signOut()}>
          Sign out
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
