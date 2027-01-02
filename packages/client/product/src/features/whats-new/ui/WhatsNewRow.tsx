import { ContextMenu, MENU_NOTE_CLASS_NAME } from '@repo/ui-kit/overlays';
import { Bell, ExternalLink } from '@repo/ui-kit/icons';
import { SIDEBAR_MENU_ROW_CLASS_NAME } from '@/shared/app-shell/sidebar/rowStyles';
import { useSidebar } from '@/shared/app-shell/sidebar/SidebarContext';
import { GITHUB_RELEASES_URL } from '@/shared/githubLinks';
import { openInBrowser } from '@/shared/openInBrowser';
import { useLatestReleases } from '../queries/useLatestReleases';

const LABEL = "What's new";

/** The sidebar's way to the release notes, which are on GitHub. */
export function WhatsNewRow() {
  const { open } = useSidebar();
  return (
    <ContextMenu placement='top-start'>
      <ContextMenu.ButtonTrigger
        label={LABEL}
        tooltip={open ? '' : LABEL}
        tooltipPlacement='right'
        className={SIDEBAR_MENU_ROW_CLASS_NAME}
      >
        <Bell
          aria-hidden='true'
          size={16}
          strokeWidth={1.5}
          className='shrink-0'
        />
        <span className='min-w-0 flex-1 overflow-hidden whitespace-nowrap'>
          {LABEL}
        </span>
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content className='w-52'>
        <LatestReleases />
        <ContextMenu.Item
          onSelect={() => openInBrowser(GITHUB_RELEASES_URL)}
          shortcut={<ExternalLink size={14} strokeWidth={1.5} />}
        >
          Show more
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}

/** Asked for once the menu opens. Without an answer the menu still leads to all of them. */
function LatestReleases() {
  const { data: releases, isLoading } = useLatestReleases();
  if (isLoading) {
    return (
      <>
        <p className={MENU_NOTE_CLASS_NAME}>Loading releases…</p>
        <ContextMenu.Separator />
      </>
    );
  }
  if (!releases?.length) return null;
  return (
    <>
      {releases.map(({ name, url, publishedAt }) => (
        <ContextMenu.Item
          key={url}
          onSelect={() => openInBrowser(url)}
          shortcut={new Date(publishedAt).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
          })}
        >
          {name}
        </ContextMenu.Item>
      ))}
      <ContextMenu.Separator />
    </>
  );
}
