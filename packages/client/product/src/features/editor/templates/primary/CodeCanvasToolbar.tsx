import { AGENT_MAX_SELECTED_IDS } from '@repo/api-contracts';
import { Code } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { cn } from '@repo/ui-kit/utils/cn';
import { useCodeCanvasFrames } from '@/features/editor/core/code-mode/useCodeCanvasFrames';
import { useActiveTool } from '@/features/editor/core/hooks';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { toolbarControlGeometryClassName } from '@/features/editor/ui/toolbar/metrics';
import { CommentTool } from '@/features/editor/ui/toolbar/tools';
import { MoveToolMenu } from './MoveToolMenu';
import { useWorkSpace } from './WorkSpaceContext';

const BRING_TO_CODE_PROMPT = 'Implement the selected canvas elements in code.';

export function CodeCanvasToolbar({ onFocusChat }: { onFocusChat(): void }) {
  const { session, pageId, selectedIds } = useCodeCanvasFrames();
  const workspace = useWorkSpace();
  const { activeTool } = useActiveTool();
  const reason = !workspace.hasChatComposer
    ? 'Chat is unavailable'
    : !pageId || selectedIds.size === 0
      ? 'Select items on the canvas'
      : selectedIds.size > AGENT_MAX_SELECTED_IDS
        ? `Select up to ${AGENT_MAX_SELECTED_IDS} items`
        : undefined;

  function bringSelection() {
    if (reason || !session.binding.isCurrent()) return;
    workspace.prepareChatDraft(BRING_TO_CODE_PROMPT);
    requestAnimationFrame(onFocusChat);
  }

  return (
    <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
      <div role='toolbar' aria-label='Code canvas tools'>
        <Toolbar.Bar className='gap-1'>
          <MoveToolMenu />
          <CommentTool />
          <Toolbar.Separator />
          <Tooltip label={reason ?? 'Bring to code'}>
            <ToolIconButton
              showIndicator={false}
              className={cn(
                toolbarControlGeometryClassName(false, true),
                'w-auto rounded-lg px-2.5 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-foreground-secondary',
              )}
              aria-label='Bring to code'
              icon={
                <span className='flex items-center gap-1.5 whitespace-nowrap text-label font-medium'>
                  <Code size={16} aria-hidden='true' />
                  Bring to code
                </span>
              }
              disabled={!!reason}
              onClick={bringSelection}
            />
          </Tooltip>
        </Toolbar.Bar>
      </div>
    </Toolbar.Provider>
  );
}
