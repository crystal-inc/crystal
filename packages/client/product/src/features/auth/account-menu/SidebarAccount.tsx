import { AccountMenu } from './AccountMenu';

/**
 * Identity anchors a sidebar's foot: one control, the account's own menu, so the way to
 * Settings, the profile and out of the session sits under the name it belongs to.
 */
export function SidebarAccount() {
  return (
    <div className='mt-auto shrink-0 pt-4'>
      <AccountMenu appearance='sidebar' />
    </div>
  );
}
