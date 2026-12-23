import { ChevronDown, ChevronRight, Clock } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useSidebarRecents, type SidebarRecentFile } from './useSidebarRecents';

/**
 * Recents over the files last opened, hung on a line from its icon. The row opens the page of all
 * of them; the chevron at its end folds the files away.
 */
export function SidebarRecents({
  active,
  cloud,
}: {
  active: boolean;
  cloud: boolean;
}) {
  const { navigate } = useCatalogNavigation();
  const { files, expanded, toggle } = useSidebarRecents({ cloud });
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <>
      <div className='relative shrink-0'>
        <SidebarRow
          icon={Clock}
          label='Recents'
          active={active}
          className={cn(files.length > 0 && 'pr-9')}
          onClick={() => navigate({ screen: 'recents' })}
        />
        {files.length > 0 ? (
          <button
            type='button'
            aria-expanded={expanded}
            aria-label='Recent files'
            className={cn(
              HEADER_ICON_BUTTON_CLASS_NAME,
              'absolute inset-y-0 right-2 my-auto text-app-label-faint',
            )}
            onClick={toggle}
          >
            <Chevron aria-hidden='true' size={16} strokeWidth={1.5} />
          </button>
        ) : null}
      </div>
      {expanded && files.length > 0 ? (
        <ul
          aria-label='Recent files'
          className='relative flex min-w-0 flex-col gap-0.5 pl-7 before:absolute before:inset-y-px before:left-5 before:border-l-[0.5px] before:border-foreground/10'
        >
          {files.map((file) => (
            <RecentFile
              key={file.id}
              file={file}
              onOpen={() =>
                navigate({ screen: 'editor', workspaceId: file.id })
              }
            />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function RecentFile({
  file,
  onOpen,
}: {
  file: SidebarRecentFile;
  onOpen: () => void;
}) {
  return (
    <li className='min-w-0' {...REPLAY_PRIVATE}>
      <button
        type='button'
        className='flex h-[46px] w-full min-w-0 flex-col justify-center rounded-[10px] px-3 text-left text-[13px] leading-[18px] font-medium text-[var(--sidebar-row-text)] transition-colors hover:bg-[var(--editor-list-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        onClick={onOpen}
      >
        <OverflowFadeText className='w-full'>{file.name}</OverflowFadeText>
        <OverflowFadeText className='w-full text-[11px] leading-4 font-normal text-[var(--editor-list-label)]'>
          {file.detail}
        </OverflowFadeText>
      </button>
    </li>
  );
}
