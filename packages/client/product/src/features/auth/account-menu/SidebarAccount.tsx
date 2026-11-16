import { Settings2 } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import { AccountMenu } from './AccountMenu';
import { sidebarAccountControl } from './sidebarAccountControl';

/**
 * Identity anchors a sidebar's foot, the way the AI apps the tray window borrows from keep
 * theirs: the account's own menu, so the way to the profile and out of the session sits under the
 * name it belongs to, and the gear beside it opens Settings in one click.
 */
export function SidebarAccount() {
  const openSettings = useOpenSettings();
  return (
    <div className='mt-auto flex shrink-0 items-center gap-1 pt-4'>
      <div className='min-w-0 flex-1'>
        <AccountMenu appearance='sidebar' />
      </div>
      <Tooltip label='Settings'>
        <button
          type='button'
          aria-label='Settings'
          onClick={openSettings}
          className={`${sidebarAccountControl} aspect-square shrink-0 justify-center text-[var(--dashboard-text-tertiary)]`}
        >
          <Settings2 aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </Tooltip>
    </div>
  );
}
