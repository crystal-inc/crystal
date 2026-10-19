import type { WorkspaceDoc } from '@repo/workspace';
import { useAgentCanvasRuns } from '../hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from './AgentWorkIndicator';

/** Page chrome borrows the same document run state, independent of chat or selected page. */
export function PageAgentWorkIndicator({
  document,
  pageId,
}: {
  document: WorkspaceDoc;
  pageId: string;
}) {
  const runs = useAgentCanvasRuns(document);
  if (!runs.some((run) => run.pageIds.includes(pageId))) return null;
  return (
    <AgentWorkIndicator
      className='agent-page-loader'
      data-agent-page={pageId}
    />
  );
}
