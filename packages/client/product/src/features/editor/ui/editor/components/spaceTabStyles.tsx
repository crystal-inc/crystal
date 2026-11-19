import { FileBlank, Globe } from '@repo/ui-kit/icons';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';

/**
 * A pane's tabs are the titlebar's page tabs at pane scale: the same weight,
 * the same muted ink at rest; the active one is a card like the pane under it
 * (the subtle surface plus the pane's two-layer shadow, never a border), and
 * the control fill is only the hover of an inactive one.
 */
export const spaceTabLabelClassName =
  'flex h-full min-w-0 items-center gap-1.5 rounded-[7px] pl-2.5 pr-1.5 text-label font-[420] leading-[1.25]';
export const spaceTabCloseClassName =
  'mr-1 flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[var(--page-tab-resource-icon)]';
export const spaceTabShellClassName = (active: boolean) =>
  `flex h-[22px] max-w-44 shrink-0 items-center rounded-[7px] ${active ? 'bg-[var(--app-subtle-bg)] text-foreground shadow-[0_0_1px_rgba(0,0,0,0.12),0_1px_2px_rgba(0,0,0,0.04)]' : 'text-app-label-muted hover:bg-app-control hover:text-foreground'}`;

export function SpaceTabLabel({
  browser,
  title,
}: {
  browser?: boolean;
  title: string;
}) {
  const Icon = browser ? Globe : FileBlank;
  return (
    <>
      <Icon
        size={12}
        className='shrink-0 text-[var(--page-tab-resource-icon)]'
        aria-hidden='true'
      />
      <OverflowFadeText className='[--overflow-fade-width:12px]'>
        {title}
      </OverflowFadeText>
    </>
  );
}
