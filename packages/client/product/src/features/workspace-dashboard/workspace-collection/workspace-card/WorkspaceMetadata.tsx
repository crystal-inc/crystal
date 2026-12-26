import type { WorkspaceSummary } from '@repo/workspace';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { workspaceShortDateLabel } from './labels';

/** A card's strip, one line as tall as the prompt's: the file's name, and when it was last open. */
export function WorkspaceMetadata({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <div className='flex h-9 min-w-0 items-center gap-2 px-3'>
      <OverflowFadeText
        className='min-w-0 flex-1 text-[13px] leading-5 text-[var(--editor-list-text)] transition-colors group-hover:text-foreground'
        title={workspace.name}
        {...REPLAY_PRIVATE}
      >
        {workspace.name}
      </OverflowFadeText>
      <span className='shrink-0 text-[11px] leading-5 text-[var(--editor-list-label)]'>
        {workspaceShortDateLabel(workspace)}
      </span>
    </div>
  );
}
