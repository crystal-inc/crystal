import { useCanvasTokensActions } from '@/features/editor/core/hooks/useCanvasTokens';
import { CodeView } from '@/features/code-link/ui/CodeView';
import { TokensPanelActions } from '@/features/tokens/panel';
import type { PanelContextValue, PanelRevealMotion } from '@/shared/panel';
import { WorkSpaceColumn, WorkSpaceColumnHeader } from './WorkSpaceColumn';
import { WorkSpaceComponentsForFile } from './WorkSpaceComponents';
import { useWorkSpace } from './WorkSpaceContext';
import { WorkSpaceTokens } from './WorkSpaceTokens';

const TITLES = {
  tokens: 'Tokens',
  components: 'Components',
  code: 'Code',
} as const;

/** The open file's Tokens, Components or Code, right of the canvas. */
export function FilePanelColumn({
  panel,
  reveal,
}: {
  panel: PanelContextValue;
  reveal: PanelRevealMotion;
}) {
  const { filePanelOpen, filePanelView } = useWorkSpace();
  const { reveal: revealCanvasTokens } = useCanvasTokensActions();
  const title = TITLES[filePanelView];
  return (
    <WorkSpaceColumn
      label={title}
      open={filePanelOpen}
      panel={panel}
      reveal={reveal}
    >
      <WorkSpaceColumnHeader
        title={title}
        close={{ label: `Close ${title}`, onClose: panel.actions.toggle }}
        actions={
          filePanelView === 'tokens' ? (
            <TokensPanelActions
              // Pinning is the only thing that puts Tokens on the canvas, and
              // they are shown in one place at a time.
              onPinToCanvas={() => {
                revealCanvasTokens();
                panel.actions.toggle();
              }}
            />
          ) : null
        }
      />
      <div className='flex min-h-0 flex-1 flex-col pt-3'>
        {filePanelView === 'components' ? (
          <WorkSpaceComponentsForFile />
        ) : filePanelView === 'code' ? (
          <CodeView />
        ) : (
          <WorkSpaceTokens />
        )}
      </div>
    </WorkSpaceColumn>
  );
}
